"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { brlPrecise } from "@/lib/financeiro/format";
import { INTERVALO_ENTRE_PAGAMENTOS_MS } from "@/lib/financeiro/inter-ritmo";
import { urlDaOrigem } from "@/lib/url-origem";

/**
 * "Confiro pessoa a pessoa e mando pagar": a tabela de reembolsos e a de
 * comissões do mês (02/11/2026). Um componente só para as duas porque o envio
 * ao Inter é o trecho que não pode divergir.
 *
 * Cada linha é uma linha de Contas a pagar (mesma `chaveDedupe`, mesmo
 * `fin_payment_request.source_id`): clicar aqui e lá não cria ordem em dobro,
 * o índice único devolve `jaExistiam`. O valor do PIX é o de lá; o detalhe
 * embaixo é para conferir, e a tela avisa quando a soma dele diverge.
 */

export type DetalhePagar = { chave: string; texto: string; valorCents: number };

export type LinhaPagar = {
  chaveDedupe: string;
  personId: number;
  pessoa: string;
  /** Ex.: "consultoria", "obras" — vazio no reembolso, que é um PIX por pessoa. */
  rotulo: string | null;
  valorCents: number;
  counterpartyId: number | null;
  descricao: string;
  categoryId: number | null;
  nucleo: string | null;
  origemTabela: string | null;
  origemId: number | null;
  pix: string | null;
  impedimento: string | null;
  ordem: { id: number; code: string; status: string; pagoCents: number; dia?: string | null } | null;
  detalhes: DetalhePagar[];
  /** Aviso ao lado do nome (ex.: comissão de obra sai pelo Nubank). */
  alerta?: string | null;
};

const ROTULO_ORDEM: Record<string, string> = {
  rascunho: "⚠ não foi ao banco",
  aprovada: "aprovada, não enviada",
  aguardando_autorizacao: "no Inter — aprovar no app",
  pago: "paga",
  pago_parcial: "paga em parte"
};
const PODEM_SAIR = new Set(["rascunho", "aprovada"]);

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

function diaSeguinte(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * O erro do Inter em português de quem vai corrigir. Em 31/12/2026, 8 de 25
 * salários voltaram "PIXP30 Limite excedido" e 1 "DCT23 Chave não cadastrada"
 * — o JSON cru na tela não dizia o que fazer.
 */
export function explicarErro(motivo: string): { titulo: string; dica: string } {
  if (/PIXP30|limite di[aá]rio|Limite excedido/i.test(motivo))
    return {
      titulo: "Limite diário de PIX do Inter atingido",
      dica: "Reenvie para o dia seguinte (já sugerido na data) ou aumente o limite no app do Inter."
    };
  if (/DCT23|Chave n[aã]o cadastrada/i.test(motivo))
    return { titulo: "Chave PIX não existe", dica: "Peça a chave certa à pessoa, corrija o cadastro e reenvie." };
  if (/data|scheduled|passado/i.test(motivo))
    return { titulo: "Data recusada", dica: "Escolha hoje ou um dia à frente e reenvie." };
  return { titulo: "O banco recusou", dica: motivo.slice(0, 220) };
}

type Falha = { chave: string; rotulo: string; valorCents: number; motivo: string };
type Resultado = {
  dia: string;
  enviadas: { chave: string; rotulo: string; valorCents: number }[];
  falhas: Falha[];
  avisos: string[];
  terminou: boolean;
};

export function FinPagarPorPessoa({
  linhas,
  mesPagamento,
  hoje,
  cabecalho,
  vazio
}: {
  linhas: LinhaPagar[];
  mesPagamento: string;
  hoje: string;
  cabecalho: ReactNode;
  vazio: string;
}) {
  const router = useRouter();
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  // Aberto por padrão: o uso é conferir pessoa a pessoa, item a item.
  const [abertas, setAbertas] = useState<Set<string>>(() => new Set(linhas.map((l) => l.chaveDedupe)));
  const [fPessoa, setFPessoa] = useState("");
  const [fRotulo, setFRotulo] = useState("");
  const [dia, setDia] = useState(() => {
    const padrao = `${mesPagamento.slice(0, 7)}-02`;
    return padrao < hoje ? hoje : padrao;
  });
  const [emVoo, setEmVoo] = useState(false);
  const [progresso, setProgresso] = useState<string | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const parar = useRef(false);
  const falhaPorChave = useMemo(() => new Map((resultado?.falhas ?? []).map((f) => [f.chave, f])), [resultado]);

  // `?marcar=todos` abre com tudo que pode sair já marcado: o dono quer ver o
  // total do envio antes de clicar (pedido de 01/12/2026). Só marca; enviar
  // continua exigindo o clique e a confirmação.
  useEffect(() => {
    // `?marcar=consultoria` marca só aquele tipo (comissão de obra sai pelo Nubank).
    const busca = new URLSearchParams(window.location.search);
    const marcar = busca.get("marcar");
    if (!marcar) return;
    // `&exceto=91,95` deixa pessoas de fora (ex.: quem saiu da empresa).
    // `&exceto=107:salario:2` deixa só aquela linha de fora (Rita, jan/27:
    // faltou as últimas semanas, recebe uma parte só).
    const tokens = (busca.get("exceto") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    const exceto = new Set(tokens.filter((x) => /^\d+$/.test(x)).map(Number));
    const linhasFora = tokens.filter((x) => !/^\d+$/.test(x));
    setMarcadas(
      new Set(
        linhas
          .filter((l) => marcar === "todos" || l.rotulo === marcar)
          .filter((l) => !exceto.has(l.personId))
          .filter((l) => !linhasFora.some((t) => l.chaveDedupe.endsWith(`fin_person:${t}`)))
          .filter((l) => !l.impedimento && l.valorCents > 0 && (!l.ordem || PODEM_SAIR.has(l.ordem.status)))
          .map((l) => l.chaveDedupe)
      )
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pessoas = useMemo(
    () => [...new Map(linhas.map((l) => [l.personId, l.pessoa])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    [linhas]
  );
  const rotulos = useMemo(() => [...new Set(linhas.map((l) => l.rotulo).filter(Boolean))] as string[], [linhas]);

  const visiveis = useMemo(
    () =>
      linhas
        .filter((l) => (!fPessoa || String(l.personId) === fPessoa) && (!fRotulo || l.rotulo === fRotulo))
        .sort((a, b) => a.pessoa.localeCompare(b.pessoa) || (a.rotulo ?? "").localeCompare(b.rotulo ?? "")),
    [linhas, fPessoa, fRotulo]
  );

  const podeMarcar = (l: LinhaPagar) =>
    !l.impedimento && l.valorCents > 0 && (!l.ordem || PODEM_SAIR.has(l.ordem.status));

  const selecionaveis = visiveis.filter(podeMarcar);
  const escolhidas = visiveis.filter((l) => marcadas.has(l.chaveDedupe) && podeMarcar(l));
  const totalEscolhido = escolhidas.reduce((s, l) => s + l.valorCents, 0);
  const total = visiveis.reduce((s, l) => s + l.valorCents, 0);
  const aPagar = visiveis.filter((l) => !l.ordem || PODEM_SAIR.has(l.ordem.status)).reduce((s, l) => s + l.valorCents, 0);
  const nome = (l: LinhaPagar) => (l.rotulo ? `${l.pessoa} · ${l.rotulo}` : l.pessoa);

  function alternar(chave: string) {
    setMarcadas((m) => {
      const n = new Set(m);
      if (n.has(chave)) n.delete(chave);
      else n.add(chave);
      return n;
    });
  }

  async function programarEEnviar() {
    if (!escolhidas.length || emVoo) return;
    if (dia < hoje) {
      setResultado({ dia, enviadas: [], falhas: [], avisos: ["A data do pagamento já passou — o Inter recusa. Escolha hoje ou depois."], terminou: true });
      return;
    }
    const ok = window.confirm(
      `Programar ${escolhidas.length} pagamento(s), ${brlPrecise(totalEscolhido)}, para ${dia.split("-").reverse().join("/")} e enviar ao Inter?\n\n` +
        escolhidas.map((l) => `• ${nome(l)} ${brlPrecise(l.valorCents)}`).join("\n") +
        `\n\nNada é pago aqui: cada ordem para em "aguardando autorização" e você aprova no app do Inter.`
    );
    if (!ok) return;
    setEmVoo(true);
    parar.current = false;
    const res: Resultado = { dia, enviadas: [], falhas: [], avisos: [], terminou: false };
    const publicar = () => setResultado({ ...res, enviadas: [...res.enviadas], falhas: [...res.falhas], avisos: [...res.avisos] });
    publicar();
    const porChave = new Map(escolhidas.map((l) => [l.chaveDedupe, l]));
    const rot = (c: string) => (porChave.get(c) ? nome(porChave.get(c)!) : c);
    const val = (c: string) => porChave.get(c)?.valorCents ?? 0;
    try {
      const r = await fetch(urlDaOrigem("/api/financeiro/contas-a-pagar/programar"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scheduledFor: dia,
          metodo: "pix",
          alvos: escolhidas.map((l) => ({
            chaveDedupe: l.chaveDedupe,
            origemTabela: l.origemTabela,
            origemId: l.origemId,
            counterpartyId: l.counterpartyId,
            descricao: l.descricao,
            valorCents: l.valorCents,
            dueDate: dia,
            categoryId: l.categoryId,
            nucleo: l.nucleo
          }))
        })
      });
      const corpo = (await r.json().catch(() => ({}))) as {
        criadas?: { id?: number; code?: string; chaveDedupe?: string }[];
        jaExistiam?: { id?: number; code?: string; chaveDedupe?: string; status?: string }[];
        recusadas?: { chaveDedupe?: string; motivo?: string }[];
        error?: string;
      };
      if (!r.ok) throw new Error(corpo.error ?? `não programou (HTTP ${r.status})`);
      setMarcadas(new Set());

      for (const x of corpo.recusadas ?? [])
        res.falhas.push({ chave: x.chaveDedupe ?? "", rotulo: rot(x.chaveDedupe ?? ""), valorCents: val(x.chaveDedupe ?? ""), motivo: x.motivo ?? "recusada" });
      const fila: { id: number; chave: string }[] = [];
      for (const c of corpo.criadas ?? []) if (typeof c.id === "number") fila.push({ id: c.id, chave: c.chaveDedupe ?? "" });
      const remarcar: number[] = [];
      for (const j of corpo.jaExistiam ?? []) {
        // `aguardando_autorizacao` já está no banco: reenviar é o caminho para pagar duas vezes.
        if (typeof j.id === "number" && PODEM_SAIR.has(String(j.status))) {
          fila.push({ id: j.id, chave: j.chaveDedupe ?? "" });
          remarcar.push(j.id);
        } else res.avisos.push(`${rot(j.chaveDedupe ?? "")}: já estava no banco (${j.code}, ${j.status}) — não reenviei`);
      }
      // A ordem que já existia (o envio anterior falhou) guarda a data antiga.
      // Sem remarcar, o reenvio sairia de novo para o dia que estourou o limite.
      if (remarcar.length) {
        const rr = await fetch(urlDaOrigem("/api/financeiro/contas-a-pagar/programar"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ acao: "reagendar", ids: remarcar, scheduledFor: dia })
        });
        if (!rr.ok) res.avisos.push(`Não consegui remarcar ${remarcar.length} ordem(ns) para ${dia.split("-").reverse().join("/")}; elas saem na data antiga.`);
      }
      publicar();

      // Uma a uma, no ritmo do Inter — mesmo intervalo de Contas a pagar.
      for (let i = 0; i < fila.length; i++) {
        if (i > 0) for (let ja = 0; ja < INTERVALO_ENTRE_PAGAMENTOS_MS && !parar.current; ja += 200) await esperar(200);
        if (parar.current) {
          for (const f of fila.slice(i)) res.falhas.push({ chave: f.chave, rotulo: rot(f.chave), valorCents: val(f.chave), motivo: "envio parado por você antes desta" });
          break;
        }
        setProgresso(`Enviando ${i + 1} de ${fila.length}: ${rot(fila[i].chave)}`);
        try {
          const e = await fetch(urlDaOrigem("/api/financeiro/contas-a-pagar/programar"), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: fila[i].id })
          });
          const ej = (await e.json().catch(() => ({}))) as { error?: string };
          if (e.ok) res.enviadas.push({ chave: fila[i].chave, rotulo: rot(fila[i].chave), valorCents: val(fila[i].chave) });
          else res.falhas.push({ chave: fila[i].chave, rotulo: rot(fila[i].chave), valorCents: val(fila[i].chave), motivo: ej.error ?? `HTTP ${e.status}` });
          publicar();
          if (e.status === 503) {
            for (const f of fila.slice(i + 1)) res.falhas.push({ chave: f.chave, rotulo: rot(f.chave), valorCents: val(f.chave), motivo: "o banco ficou indisponível antes desta" });
            break;
          }
        } catch (err) {
          res.falhas.push({
            chave: fila[i].chave,
            rotulo: rot(fila[i].chave),
            valorCents: val(fila[i].chave),
            motivo: `a requisição não completou (${err instanceof Error ? err.message : "rede"}) — confira em Aprovações antes de reenviar`
          });
          publicar();
        }
      }
    } catch (err) {
      res.avisos.push(err instanceof Error ? err.message : "não programou");
    } finally {
      res.terminou = true;
      publicar();
      setProgresso(null);
      // Já deixa a próxima tentativa no dia seguinte — o usuário pode trocar.
      if (res.falhas.length) setDia(diaSeguinte(dia));
      setEmVoo(false);
      router.refresh();
    }
  }

  const naoEnviadas = linhas.filter((l) => l.ordem && PODEM_SAIR.has(l.ordem.status) && podeMarcar(l));

  function selecionarFalhas() {
    const chaves = new Set((resultado?.falhas ?? []).map((f) => f.chave));
    setMarcadas(new Set(linhas.filter((l) => chaves.has(l.chaveDedupe) && podeMarcar(l)).map((l) => l.chaveDedupe)));
  }

  if (!linhas.length) return <p className="fin-card-hint" style={{ marginTop: 12 }}>{vazio}</p>;

  return (
    <>
      <p className="fin-card-hint" style={{ marginTop: 12 }}>
        {cabecalho} Na tabela: <strong>{brlPrecise(total)}</strong> em {visiveis.length} PIX · ainda a enviar{" "}
        <strong>{brlPrecise(aPagar)}</strong>.
      </p>

      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", margin: "8px 0" }}>
        <select className="fin-select" value={fPessoa} onChange={(e) => setFPessoa(e.target.value)} aria-label="Pessoa">
          <option value="">todas as pessoas</option>
          {pessoas.map(([id, n]) => (
            <option key={id} value={id}>
              {n}
            </option>
          ))}
        </select>
        {rotulos.length > 1 ? (
          <select className="fin-select" value={fRotulo} onChange={(e) => setFRotulo(e.target.value)} aria-label="Tipo">
            <option value="">todos os tipos</option>
            {rotulos.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        ) : null}
        <button
          type="button"
          className="fin-btn-ghost fin-btn-mini"
          onClick={() => setAbertas(abertas.size ? new Set() : new Set(linhas.map((l) => l.chaveDedupe)))}
        >
          {abertas.size ? "recolher detalhes" : "abrir detalhes"}
        </button>
        <button
          type="button"
          className="fin-btn-ghost fin-btn-mini"
          disabled={emVoo || !selecionaveis.length}
          onClick={() =>
            setMarcadas(
              escolhidas.length === selecionaveis.length ? new Set() : new Set(selecionaveis.map((l) => l.chaveDedupe))
            )
          }
        >
          {escolhidas.length === selecionaveis.length && selecionaveis.length
            ? "desmarcar todos"
            : `marcar todos os que podem sair (${selecionaveis.length})`}
        </button>
        <label className="fin-card-hint">
          pagar em{" "}
          <input type="date" className="fin-input" value={dia} min={hoje} onChange={(e) => setDia(e.target.value)} disabled={emVoo} />
        </label>
        <button type="button" className="fin-btn-primary" disabled={emVoo || !escolhidas.length} onClick={programarEEnviar}>
          {emVoo ? "enviando…" : `Programar e enviar ao Inter (${escolhidas.length} · ${brlPrecise(totalEscolhido)})`}
        </button>
        {emVoo ? (
          <button type="button" className="fin-btn-ghost fin-btn-mini" onClick={() => (parar.current = true)}>
            parar
          </button>
        ) : null}
      </div>

      {progresso ? <p className="fin-card-hint">… {progresso}</p> : null}

      {naoEnviadas.length && !emVoo ? (
        <div className="fin-alert" role="status" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          ⚠ {naoEnviadas.length} PIX programados ainda não foram ao banco ({brlPrecise(naoEnviadas.reduce((s, l) => s + l.valorCents, 0))}):{" "}
          {naoEnviadas.map((l) => nome(l)).join(", ")}.
          <button
            type="button"
            className="fin-btn-ghost fin-btn-mini"
            onClick={() => {
              setMarcadas(new Set(naoEnviadas.map((l) => l.chaveDedupe)));
              if (dia <= hoje) setDia(diaSeguinte(hoje));
            }}
          >
            selecionar para reenviar
          </button>
        </div>
      ) : null}

      {resultado ? (
        <section className="card" aria-label="Resultado do envio" style={{ margin: "8px 0" }}>
          <h3 className="card-title" style={{ marginTop: 0 }}>
            {resultado.terminou ? "Resultado do envio" : "Enviando…"} · {resultado.dia.split("-").reverse().join("/")}
          </h3>
          <p className="fin-card-hint">
            ✓ {resultado.enviadas.length} no Inter ({brlPrecise(resultado.enviadas.reduce((s, x) => s + x.valorCents, 0))}) · ✗{" "}
            {resultado.falhas.length} com erro ({brlPrecise(resultado.falhas.reduce((s, x) => s + x.valorCents, 0))})
          </p>
          {resultado.falhas.length ? (
            <>
              <table className="fin-table">
                <thead>
                  <tr>
                    <th>Com erro</th>
                    <th className="num">Valor</th>
                    <th>O que houve</th>
                    <th>O que fazer</th>
                  </tr>
                </thead>
                <tbody>
                  {resultado.falhas.map((f, i) => {
                    const e = explicarErro(f.motivo);
                    return (
                      <tr key={`${f.chave}-${i}`}>
                        <td>✗ {f.rotulo}</td>
                        <td className="num fin-table-money">{brlPrecise(f.valorCents)}</td>
                        <td title={f.motivo}>{e.titulo}</td>
                        <td className="fin-desc-sub">{e.dica}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {resultado.terminou ? (
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 8 }}>
                  <button type="button" className="fin-btn-primary" onClick={selecionarFalhas}>
                    Selecionar os {resultado.falhas.length} com erro para reenviar
                  </button>
                  <span className="fin-card-hint">
                    A data já foi para {dia.split("-").reverse().join("/")} — troque no campo &quot;pagar em&quot; se quiser.
                  </span>
                </div>
              ) : null}
            </>
          ) : null}
          {resultado.enviadas.length ? (
            <details>
              <summary className="fin-card-hint" style={{ cursor: "pointer" }}>
                Ver os {resultado.enviadas.length} que foram ao Inter
              </summary>
              <ul className="fin-card-hint" style={{ paddingLeft: 18 }}>
                {resultado.enviadas.map((x) => (
                  <li key={x.chave}>
                    ✓ {x.rotulo} {brlPrecise(x.valorCents)} — aguardando sua aprovação no app do Inter
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {resultado.avisos.map((a, i) => (
            <p key={i} className="fin-card-hint">
              · {a}
            </p>
          ))}
          {resultado.terminou ? (
            <p className="fin-card-hint">
              <a href={urlDaOrigem(`/financeiro/pagamentos?mes=${mesPagamento.slice(0, 7)}#extrato`)}>
                Abrir o extrato do mês (PDF, Excel ou texto para WhatsApp) →
              </a>
            </p>
          ) : null}
        </section>
      ) : null}

      <table className="fin-table">
        <thead>
          <tr>
            <th />
            <th>Pessoa</th>
            <th>Tipo</th>
            <th className="num">Lançamentos</th>
            <th className="num">PIX</th>
            <th>Chave</th>
            <th>Situação</th>
          </tr>
        </thead>
        <tbody>
          {visiveis.map((l) => {
            const aberta = abertas.has(l.chaveDedupe);
            const soma = l.detalhes.reduce((s, d) => s + d.valorCents, 0);
            const situacao = l.ordem
              ? `${l.ordem.code} · ${ROTULO_ORDEM[l.ordem.status] ?? l.ordem.status}${l.ordem.dia ? ` · ${l.ordem.dia.slice(8, 10)}/${l.ordem.dia.slice(5, 7)}` : ""}`
              : l.impedimento ?? "a programar";
            return (
              <Fragment key={l.chaveDedupe}>
                <tr>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`selecionar ${nome(l)}`}
                      disabled={emVoo || !podeMarcar(l)}
                      checked={marcadas.has(l.chaveDedupe) && podeMarcar(l)}
                      onChange={() => alternar(l.chaveDedupe)}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="fin-btn-ghost fin-btn-mini"
                      onClick={() =>
                        setAbertas((a) => {
                          const n = new Set(a);
                          if (n.has(l.chaveDedupe)) n.delete(l.chaveDedupe);
                          else n.add(l.chaveDedupe);
                          return n;
                        })
                      }
                    >
                      {aberta ? "▾" : "▸"} {l.pessoa}
                    </button>
                    {l.alerta ? <div className="fin-desc-sub">⚠ {l.alerta}</div> : null}
                    {falhaPorChave.get(l.chaveDedupe) ? (
                      <div className="fin-desc-sub" style={{ color: "var(--danger, #b42318)" }}>
                        ✗ {explicarErro(falhaPorChave.get(l.chaveDedupe)!.motivo).titulo}
                      </div>
                    ) : null}
                  </td>
                  <td>{l.rotulo ? <span className="fin-tag">{l.rotulo}</span> : "—"}</td>
                  <td className="num">{l.detalhes.length}</td>
                  <td className="num fin-table-money">
                    <strong>{brlPrecise(l.valorCents)}</strong>
                    {l.detalhes.length && soma !== l.valorCents ? (
                      <div className="fin-desc-sub" title="A ordem usa o valor de Contas a pagar">
                        lançamentos somam {brlPrecise(soma)}
                      </div>
                    ) : null}
                  </td>
                  <td className="fin-desc-sub">{l.pix ?? "sem chave"}</td>
                  <td>
                    <span className="fin-tag">{situacao}</span>
                  </td>
                </tr>
                {aberta
                  ? l.detalhes.map((d) => (
                      <tr key={d.chave} className="fin-desc-sub">
                        <td />
                        <td colSpan={3}>{d.texto}</td>
                        <td className="num fin-table-money">{brlPrecise(d.valorCents)}</td>
                        <td colSpan={2} />
                      </tr>
                    ))
                  : null}
              </Fragment>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th colSpan={4}>Total</th>
            <td className="num fin-table-money">
              <strong>{brlPrecise(total)}</strong>
            </td>
            <td colSpan={2} />
          </tr>
        </tfoot>
      </table>
    </>
  );
}
