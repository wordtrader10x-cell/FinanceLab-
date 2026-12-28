import { Landmark, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { loadOpenFinance, type OpenFinanceStatus } from "@/lib/open-finance/server";

/**
 * Opção de conectar banco via Open Finance dentro do FinanceLab.
 * Sem senha bancária aqui: consentimento é no provedor autorizado/banco.
 * Sem provedor configurado, o botão explica — não finge conexão.
 */
export function OpenFinanceCard() {
  const [status, setStatus] = useState<OpenFinanceStatus | null>(null);
  const [showWhy, setShowWhy] = useState(false);

  useEffect(() => {
    let active = true;
    loadOpenFinance()
      .then((data) => {
        if (active) setStatus(data);
      })
      .catch(() => {
        if (active) setStatus({ configured: false, providerName: null, connectUrl: null, connections: [] });
      });
    return () => {
      active = false;
    };
  }, []);

  const active = status?.connections.filter((c) => c.status === "active") ?? [];

  return (
    <section className="rounded-panel border border-line bg-sheet p-4 sm:p-6" aria-label="Open Finance">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Landmark className="size-5 text-accent" aria-hidden="true" />
            Conectar banco (Open Finance)
          </h2>
          <p className="mt-1 max-w-xl text-sm text-muted">
            Conecte seu banco com consentimento revogável para o FinanceLab enxergar entradas e saídas sem você
            lançar tudo na mão. <strong className="text-ink">Sua senha do banco nunca passa por aqui</strong> — a
            autorização acontece no ambiente do provedor autorizado e do seu banco. O MAGNATA só lê pelo FinanceLab,
            com permissão mínima.
          </p>
          {active.length > 0 ? (
            <p className="mt-2 flex items-center gap-1 text-sm text-income">
              <ShieldCheck className="size-4" aria-hidden="true" />
              Conectado: {active.map((c) => c.institutionName ?? c.provider).join(", ")}
            </p>
          ) : null}
        </div>

        {status?.configured && status.connectUrl ? (
          <Button asChild>
            <a href={status.connectUrl} target="_blank" rel="noreferrer">
              Conectar via {status.providerName}
            </a>
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => setShowWhy((v) => !v)} aria-expanded={showWhy}>
            Conectar banco
          </Button>
        )}
      </div>

      {showWhy && !status?.configured ? (
        <div className="mt-4 rounded-control border border-line bg-paper p-3 text-sm text-muted">
          <p className="font-semibold text-ink">Ainda não dá para conectar — e não vou fingir que dá.</p>
          <p className="mt-1">
            Falta o dono do FinanceLab contratar um provedor autorizado de Open Finance e ligar a chave dele no
            servidor (variáveis <code>OPEN_FINANCE_PROVIDER_NAME</code> e <code>OPEN_FINANCE_CONNECT_URL</code> na
            Vercel). Assim que isso estiver ligado, este botão abre o consentimento do provedor e você conecta seu
            banco para testar. Nenhuma senha bancária é pedida nesta tela, hoje nem depois.
          </p>
        </div>
      ) : null}
    </section>
  );
}
