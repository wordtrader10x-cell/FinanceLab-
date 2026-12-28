import { Landmark, RefreshCw, ShieldCheck, Unplug } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatBRL } from "@/lib/budget/model";
import {
  createMalvoConnectToken,
  disconnectMalvo,
  loadOpenFinance,
  registerMalvoItem,
  syncMalvoConnection,
  type OpenFinanceStatus,
} from "@/lib/open-finance/server";

/**
 * Conectar banco via Open Finance (Malvo). Consentimento é no banco, com
 * revogação a qualquer momento; senha bancária nunca passa por aqui.
 * Sem a Malvo ligada no servidor, texto comercial curto e honesto.
 */
export function OpenFinanceCard() {
  const [status, setStatus] = useState<OpenFinanceStatus | null>(null);
  const [showWhy, setShowWhy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [sandbox, setSandbox] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [Widget, setWidget] = useState<null | (typeof import("@malvo/react-connect"))["MalvoConnect"]>(null);

  useEffect(() => {
    let active = true;
    loadOpenFinance()
      .then((data) => active && setStatus(data))
      .catch(
        () =>
          active &&
          setStatus({ configured: false, sandbox: false, providerName: null, consentCostCents: 400, connections: [] }),
      );
    return () => {
      active = false;
    };
  }, []);

  const active = status?.connections.filter((c) => c.status === "active" && c.itemId) ?? [];

  async function connect() {
    // Resposta na hora, nunca botão mudo (reprovação 28/12/2026):
    // se a conexão ainda não está ligada, explica já, sem esperar rede.
    if (status && !status.configured) {
      setShowWhy(true);
      setNotice("A conexão com os bancos está chegando no plano — ainda não está ligada nesta conta.");
      return;
    }
    setBusy(true);
    setNotice("Abrindo a conexão segura com seu banco…");
    try {
      const result = await createMalvoConnectToken();
      if (!result.configured || !result.accessToken) {
        setShowWhy(true);
        setNotice("A conexão com os bancos está chegando no plano — ainda não está ligada nesta conta.");
        return;
      }
      const mod = await import("@malvo/react-connect");
      setWidget(() => mod.MalvoConnect);
      setSandbox(result.sandbox);
      setToken(result.accessToken);
    } catch {
      setNotice("Não consegui abrir a conexão agora. Tente de novo em instantes.");
    } finally {
      setBusy(false);
    }
  }

  async function onSuccess(itemId: string) {
    setToken(null);
    setBusy(true);
    try {
      const result = await registerMalvoItem({ data: { itemId } });
      setStatus(result.status);
      setNotice(
        result.imported > 0
          ? `Banco conectado! Importei ${result.imported} lançamentos — o MAGNATA já enxerga.`
          : "Banco conectado! O MAGNATA já enxerga sua conta.",
      );
    } catch {
      setNotice("Banco autorizado, mas a importação demorou. Toque em Atualizar em instantes.");
    } finally {
      setBusy(false);
    }
  }

  async function refresh(itemId: string) {
    setBusy(true);
    try {
      const result = await syncMalvoConnection({ data: { itemId } });
      setStatus(result.status);
      setNotice(result.imported > 0 ? `${result.imported} lançamentos novos importados.` : "Tudo atualizado.");
    } catch {
      setNotice("Não consegui atualizar agora. Tente de novo em instantes.");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect(itemId: string) {
    setBusy(true);
    try {
      const result = await disconnectMalvo({ data: { itemId } });
      setStatus(result.status);
      setNotice("Banco desconectado. O acesso foi revogado.");
    } catch {
      setNotice("Não consegui desconectar agora. Você também pode revogar direto no app do seu banco.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-panel border border-line bg-sheet p-4 sm:p-6" aria-label="Open Finance">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Landmark className="size-5 text-accent" aria-hidden="true" />
            Conectar banco (Open Finance)
          </h2>
          <p className="mt-1 max-w-xl text-sm text-muted">
            Conecte seu banco para o MAGNATA enxergar entradas e saídas sem você lançar tudo na mão.{" "}
            <strong className="text-ink">Sua senha do banco nunca passa por aqui</strong> — a autorização é feita no
            seu banco e você pode revogar quando quiser.
          </p>
          {active.map((c) => (
            <div key={c.id} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <span className="flex items-center gap-1 text-income">
                <ShieldCheck className="size-4" aria-hidden="true" />
                {c.institutionName ?? "Banco conectado"}
                {c.balanceCents != null ? ` · saldo ${formatBRL(c.balanceCents)}` : ""}
              </span>
              <Button variant="secondary" disabled={busy} onClick={() => c.itemId && refresh(c.itemId)}>
                <RefreshCw className="size-4" aria-hidden="true" /> Atualizar
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => c.itemId && disconnect(c.itemId)}>
                <Unplug className="size-4" aria-hidden="true" /> Desconectar
              </Button>
            </div>
          ))}
          {notice ? <p className="mt-2 text-sm text-muted" aria-live="polite">{notice}</p> : null}
        </div>

        <Button className="w-full sm:w-auto" disabled={busy} onClick={connect}>
          {busy ? "Abrindo…" : active.length > 0 ? "Conectar outro banco" : "Conectar banco"}
        </Button>
      </div>

      {showWhy && !status?.configured ? (
        <div className="mt-4 rounded-control border border-line bg-paper p-3 text-sm text-muted">
          <p className="font-semibold text-ink">Conexão bancária chegando no plano.</p>
          <p className="mt-1">
            Estamos ligando a conexão com os bancos. Enquanto isso, o MAGNATA já cuida do seu dinheiro por voz, da
            loja e da caderneta de fiado — e sua senha bancária nunca será pedida aqui.
          </p>
        </div>
      ) : null}

      {token && Widget ? (
        <Widget
          connectToken={token}
          includeSandbox={sandbox}
          countries={["BR"]}
          language="pt"
          onSuccess={({ item }) => void onSuccess(item.id)}
          onError={() => {
            setToken(null);
            setNotice("A conexão não foi concluída. Você pode tentar de novo quando quiser.");
          }}
          onClose={() => setToken(null)}
        />
      ) : null}
    </section>
  );
}
