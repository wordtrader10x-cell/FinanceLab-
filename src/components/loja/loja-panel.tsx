import { Camera, Check, MessageCircle, Package, QrCode, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatBRL, parseMoneyToCents, todayISO } from "@/lib/budget/model";
import {
  chargeMessage,
  lojaAlerts,
  marginPercent,
  marginWarning,
  openReceivablesTotal,
  pixPayload,
  whatsappChargeUrl,
  type Product,
  type Receivable,
} from "@/lib/loja/logic";
import {
  addReceivable,
  loadLoja,
  markReminded,
  savePixConfig,
  saveProduct,
  sellProduct,
  settleReceivable,
  type DayReport,
  type PixConfig,
} from "@/lib/loja/server";

/**
 * Loja do MEI + caderneta de fiado (28/12/2026).
 * Câmera lê QR/código de barras → cadastra confirmando custo/preço/estoque →
 * venda baixa estoque e gera QR Pix na chave do próprio usuário.
 * Fiado/empréstimo: cobrança educada pronta no WhatsApp, envio sempre
 * confirmado pelo usuário; dinheiro cai direto na chave dele.
 */

const inputClass =
  "h-11 w-full min-w-0 rounded-control border border-line-strong bg-paper px-3 text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent";

async function qrDataUrl(payload: string): Promise<string> {
  const QRCode = (await import("qrcode")).default;
  return QRCode.toDataURL(payload, { width: 280, margin: 1 });
}

export function LojaPanel() {
  const today = todayISO();
  const [products, setProducts] = useState<Product[]>([]);
  const [receivables, setReceivables] = useState<Receivable[]>([]);
  const [report, setReport] = useState<DayReport | null>(null);
  const [pix, setPix] = useState<PixConfig>({ pixKey: "", pixName: "", pixCity: "" });
  const [notice, setNotice] = useState("");
  const [scanning, setScanning] = useState(false);
  const [code, setCode] = useState("");
  const [form, setForm] = useState({ name: "", cost: "", price: "", stock: "1" });
  const [sale, setSale] = useState<{ product: Product; quantity: string; method: "pix" | "dinheiro" | "fiado"; debtor: string; phone: string; due: string } | null>(null);
  const [pixQr, setPixQr] = useState<{ title: string; payload: string; image: string } | null>(null);
  const [fiadoForm, setFiadoForm] = useState({ name: "", phone: "", amount: "", description: "", kind: "fiado" as "fiado" | "emprestimo", due: "" });
  const [pixForm, setPixForm] = useState<PixConfig | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const startScanRef = useRef<(() => void) | null>(null);
  const stopScanRef = useRef<(() => void) | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await loadLoja({ data: { date: todayISO() } });
      setProducts(data.products);
      setReceivables(data.receivables);
      setReport(data.report);
      setPix(data.pix);
    } catch {
      /* seção continua utilizável; próximo toque tenta de novo */
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => stopScanRef.current?.();
  }, [refresh]);

  // Comando de voz do MAGNATA (v15): "abre o QR Code" abre a câmera
  // de verdade e rola até a loja; "mostra a loja/caderneta" só rola.
  useEffect(() => {
    const show = () => {
      sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      void refresh();
    };
    const openQr = () => {
      show();
      window.setTimeout(() => startScanRef.current?.(), 350);
    };
    const closeQr = () => stopScan();
    window.addEventListener("magnata:open-qr", openQr);
    window.addEventListener("magnata:close-qr", closeQr);
    window.addEventListener("magnata:show-loja", show);
    return () => {
      window.removeEventListener("magnata:open-qr", openQr);
      window.removeEventListener("magnata:close-qr", closeQr);
      window.removeEventListener("magnata:show-loja", show);
    };
  }, [refresh]);

  const alerts = lojaAlerts(products, receivables, today);
  const open = receivables.filter((r) => !r.paidAt);
  const costCents = parseMoneyToCents(form.cost, true) ?? 0;
  const priceCents = parseMoneyToCents(form.price, true) ?? 0;
  const warning = code && (form.cost || form.price) ? marginWarning(costCents, priceCents) : null;

  function onCodeFound(found: string) {
    stopScan();
    setCode(found);
    const existing = products.find((p) => p.code === found);
    if (existing) {
      setForm({
        name: existing.name,
        cost: (existing.costCents / 100).toFixed(2).replace(".", ","),
        price: (existing.priceCents / 100).toFixed(2).replace(".", ","),
        stock: String(existing.stock),
      });
      setNotice(`Produto já cadastrado: ${existing.name}, estoque ${existing.stock}. Vender ou ajustar abaixo.`);
    } else {
      setForm({ name: "", cost: "", price: "", stock: "1" });
      setNotice("Código lido. Confirme nome, custo, preço e estoque para cadastrar.");
    }
  }

  async function startScan() {
    setScanning(true);
    setNotice("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      const video = videoRef.current;
      if (!video) throw new Error("sem vídeo");
      video.srcObject = stream;
      await video.play();
      let stopped = false;
      stopScanRef.current = () => {
        stopped = true;
        stream.getTracks().forEach((t) => t.stop());
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const Detector = (window as any).BarcodeDetector;
      if (Detector) {
        const detector = new Detector({
          formats: ["qr_code", "ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39"],
        });
        const tick = async () => {
          if (stopped) return;
          try {
            const codes = await detector.detect(video);
            if (codes?.[0]?.rawValue) {
              onCodeFound(String(codes[0].rawValue));
              return;
            }
          } catch {
            /* próximo quadro */
          }
          window.setTimeout(() => void tick(), 250);
        };
        void tick();
      } else {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromStream(stream, video, (result) => {
          if (result) onCodeFound(result.getText());
        });
        const previous = stopScanRef.current;
        stopScanRef.current = () => {
          controls.stop();
          previous?.();
        };
      }
    } catch {
      setScanning(false);
      setNotice("Não consegui abrir a câmera. Digite o código do produto abaixo.");
    }
  }

  startScanRef.current = () => void startScan();

  function stopScan() {
    stopScanRef.current?.();
    stopScanRef.current = null;
    setScanning(false);
  }

  async function submitProduct(event: React.FormEvent) {
    event.preventDefault();
    if (!code.trim() || !form.name.trim()) return;
    try {
      const data = await saveProduct({
        data: {
          code: code.trim(),
          name: form.name.trim(),
          costCents,
          priceCents,
          stock: Math.max(0, Number(form.stock) || 0),
        },
      });
      setProducts(data.products);
      setNotice(
        `Cadastrado: ${form.name.trim()} — margem ${marginPercent(costCents, priceCents)}% (${formatBRL(priceCents - costCents)} por unidade).`,
      );
    } catch {
      setNotice("Não consegui salvar agora. Confira os campos e tente de novo.");
    }
  }

  async function showPix(title: string, amountCents: number) {
    const payload = pixPayload({
      pixKey: pix.pixKey,
      amountCents,
      receiverName: pix.pixName || "FinanceLab",
      receiverCity: pix.pixCity || "Brasil",
    });
    if (!payload) {
      setNotice("Configure sua chave Pix abaixo para gerar o QR de cobrança.");
      setPixForm(pix);
      return;
    }
    setPixQr({ title, payload, image: await qrDataUrl(payload) });
  }

  async function submitSale(event: React.FormEvent) {
    event.preventDefault();
    if (!sale) return;
    try {
      const data = await sellProduct({
        data: {
          productId: sale.product.id,
          quantity: Math.max(1, Number(sale.quantity) || 1),
          paymentMethod: sale.method,
          date: today,
          debtorName: sale.debtor || undefined,
          phone: sale.phone || undefined,
          dueDate: sale.due || undefined,
        },
      });
      setProducts(data.products);
      setReceivables(data.receivables);
      setReport(data.report);
      setNotice(
        `Venda registrada: ${data.productName} por ${formatBRL(data.totalCents)}. Restam ${data.stockLeft} no estoque.`,
      );
      const method = sale.method;
      const total = data.totalCents;
      setSale(null);
      if (method === "pix") await showPix(`Cobrar ${formatBRL(total)}`, total);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não consegui registrar a venda.");
    }
  }

  async function submitFiado(event: React.FormEvent) {
    event.preventDefault();
    const amountCents = parseMoneyToCents(fiadoForm.amount);
    if (!fiadoForm.name.trim() || !amountCents) return;
    try {
      const data = await addReceivable({
        data: {
          debtorName: fiadoForm.name.trim(),
          phone: fiadoForm.phone || undefined,
          amountCents,
          description: fiadoForm.description,
          kind: fiadoForm.kind,
          date: today,
          dueDate: fiadoForm.due || undefined,
        },
      });
      setReceivables(data.receivables);
      setFiadoForm({ name: "", phone: "", amount: "", description: "", kind: "fiado", due: "" });
      setNotice(`Anotado na caderneta: ${fiadoForm.name.trim()} deve ${formatBRL(amountCents)}.`);
    } catch {
      setNotice("Não consegui anotar agora. Tente de novo.");
    }
  }

  return (
    <section ref={sectionRef} className="rounded-panel border border-line bg-sheet p-4 sm:p-6" aria-label="Loja e caderneta de fiado">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <Package className="size-5 text-accent" aria-hidden="true" />
        Loja e caderneta de fiado
      </h2>
      <p className="mt-1 text-sm text-muted">
        Aponte a câmera para o QR ou código de barras, cadastre confirmando custo, preço e estoque, venda baixando o
        estoque e cobre no Pix da sua chave. Fiado e empréstimo ficam anotados, com cobrança educada pronta no WhatsApp.
      </p>

      {report ? (
        <p className="mt-3 text-sm">
          <strong>Hoje:</strong> {report.salesCount} venda(s) · {formatBRL(report.soldCents)} vendido · lucro{" "}
          {formatBRL(report.profitCents)}
          {report.fiadoCents > 0 ? ` · ${formatBRL(report.fiadoCents)} no fiado` : ""} · a receber{" "}
          {formatBRL(openReceivablesTotal(receivables))}
        </p>
      ) : null}

      {alerts.length > 0 ? (
        <ul className="mt-3 grid gap-1 text-sm text-accent" aria-label="Avisos do MAGNATA">
          {alerts.slice(0, 6).map((alert, index) => (
            <li key={index}>• {alert.text}</li>
          ))}
        </ul>
      ) : null}

      {notice ? (
        <p className="mt-3 rounded-control border border-line bg-paper p-3 text-sm" aria-live="polite">
          {notice}
        </p>
      ) : null}

      <div className="mt-4 grid gap-3">
        {scanning ? (
          <div className="grid gap-2">
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <video ref={videoRef} playsInline muted className="aspect-[4/3] w-full rounded-control bg-black object-cover" />
            <Button type="button" variant="secondary" onClick={stopScan}>
              <X className="size-4" /> Fechar câmera
            </Button>
          </div>
        ) : (
          <Button type="button" onClick={() => void startScan()}>
            <Camera className="size-5" /> Ler QR / código de barras
          </Button>
        )}

        <form className="grid gap-2" onSubmit={(e) => void submitProduct(e)}>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-sm">
              Código
              <input className={inputClass} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Código lido ou digitado" />
            </label>
            <label className="grid gap-1 text-sm">
              Nome do produto
              <input className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Pão francês" />
            </label>
            <label className="grid gap-1 text-sm">
              Custo (R$)
              <input className={inputClass} inputMode="decimal" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} placeholder="0,00" />
            </label>
            <label className="grid gap-1 text-sm">
              Preço de venda (R$)
              <input className={inputClass} inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} placeholder="0,00" />
            </label>
            <label className="grid gap-1 text-sm">
              Estoque
              <input className={inputClass} inputMode="numeric" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} />
            </label>
            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={!code.trim() || !form.name.trim()}>
                Cadastrar produto
              </Button>
            </div>
          </div>
          {warning ? <p className="text-sm text-expense">{warning}</p> : null}
          {code && priceCents > costCents ? (
            <p className="text-sm text-income">
              Margem de {marginPercent(costCents, priceCents)}% — {formatBRL(priceCents - costCents)} por unidade.
            </p>
          ) : null}
        </form>
      </div>

      {products.length > 0 ? (
        <ul className="mt-4 divide-y divide-line" aria-label="Produtos">
          {products.map((product) => (
            <li key={product.id} className="flex flex-wrap items-center gap-2 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{product.name}</p>
                <p className="text-sm text-muted">
                  {formatBRL(product.priceCents)} · custo {formatBRL(product.costCents)} · estoque {product.stock} · código {product.code}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  setSale({ product, quantity: "1", method: "pix", debtor: "", phone: "", due: "" })
                }
              >
                Vender
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-muted">Nenhum produto ainda. Leia o primeiro código para começar.</p>
      )}

      {sale ? (
        <form className="mt-3 grid gap-2 rounded-control border border-line bg-paper p-3" onSubmit={(e) => void submitSale(e)}>
          <p className="font-medium">
            Vender {sale.product.name} — {formatBRL(sale.product.priceCents)} cada, estoque {sale.product.stock}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-sm">
              Quantidade
              <input className={inputClass} inputMode="numeric" value={sale.quantity} onChange={(e) => setSale({ ...sale, quantity: e.target.value })} />
            </label>
            <label className="grid gap-1 text-sm">
              Pagamento
              <select
                className={inputClass}
                value={sale.method}
                onChange={(e) => setSale({ ...sale, method: e.target.value as typeof sale.method })}
              >
                <option value="pix">Pix (gera QR)</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="fiado">Fiado (caderneta)</option>
              </select>
            </label>
            {sale.method === "fiado" ? (
              <>
                <label className="grid gap-1 text-sm">
                  Quem deve
                  <input className={inputClass} value={sale.debtor} onChange={(e) => setSale({ ...sale, debtor: e.target.value })} placeholder="Nome do cliente" />
                </label>
                <label className="grid gap-1 text-sm">
                  WhatsApp
                  <input className={inputClass} inputMode="tel" value={sale.phone} onChange={(e) => setSale({ ...sale, phone: e.target.value })} placeholder="DDD + número" />
                </label>
                <label className="grid gap-1 text-sm">
                  Vence em
                  <input className={inputClass} type="date" value={sale.due} onChange={(e) => setSale({ ...sale, due: e.target.value })} />
                </label>
              </>
            ) : null}
          </div>
          <div className="flex gap-2">
            <Button type="submit" className="flex-1">
              Confirmar venda
            </Button>
            <Button type="button" variant="secondary" onClick={() => setSale(null)}>
              Cancelar
            </Button>
          </div>
        </form>
      ) : null}

      {pixQr ? (
        <div className="mt-3 grid justify-items-center gap-2 rounded-control border border-line bg-paper p-4 text-center">
          <p className="font-medium">{pixQr.title}</p>
          <img src={pixQr.image} alt="QR Code Pix de cobrança" width={220} height={220} />
          <p className="max-w-full text-xs break-all text-muted">{pixQr.payload}</p>
          <Button type="button" variant="secondary" size="sm" onClick={() => setPixQr(null)}>
            Fechar QR
          </Button>
        </div>
      ) : null}

      <h3 className="mt-6 font-semibold">Caderneta — quem deve</h3>
      {open.length === 0 ? (
        <p className="mt-1 text-sm text-muted">Ninguém devendo. Venda no fiado ou anote um empréstimo abaixo.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {open.map((r) => {
            const message = chargeMessage({
              debtorName: r.debtorName,
              amountCents: r.amountCents,
              description: r.description,
              pixKey: pix.pixKey || null,
              ownerName: pix.pixName || null,
            });
            const url = whatsappChargeUrl(r.phone, message);
            return (
              <li key={r.id} className="grid gap-2 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-medium">
                    {r.debtorName} · {formatBRL(r.amountCents)}
                  </p>
                  <p className="text-sm text-muted">
                    {r.kind === "emprestimo" ? "Empréstimo" : "Fiado"} desde {r.createdDate}
                    {r.dueDate ? ` · vence ${r.dueDate}` : ""}
                    {r.description ? ` · ${r.description}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {url ? (
                    <Button asChild size="sm" variant="secondary">
                      <a href={url} target="_blank" rel="noreferrer" onClick={() => void markReminded({ data: { id: r.id } }).catch(() => undefined)}>
                        <MessageCircle className="size-4" /> Cobrar no WhatsApp
                      </a>
                    </Button>
                  ) : null}
                  <Button type="button" size="sm" variant="secondary" onClick={() => void showPix(`Cobrar ${r.debtorName}`, r.amountCents)}>
                    <QrCode className="size-4" /> QR Pix
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      void settleReceivable({ data: { id: r.id, paid: true } })
                        .then((data) => setReceivables(data.receivables))
                        .catch(() => setNotice("Não consegui marcar como pago agora."))
                    }
                  >
                    <Check className="size-4" /> Pagou
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <form className="mt-3 grid gap-2" onSubmit={(e) => void submitFiado(e)}>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-sm">
            Quem deve
            <input className={inputClass} value={fiadoForm.name} onChange={(e) => setFiadoForm({ ...fiadoForm, name: e.target.value })} placeholder="Nome" />
          </label>
          <label className="grid gap-1 text-sm">
            Valor (R$)
            <input className={inputClass} inputMode="decimal" value={fiadoForm.amount} onChange={(e) => setFiadoForm({ ...fiadoForm, amount: e.target.value })} placeholder="0,00" />
          </label>
          <label className="grid gap-1 text-sm">
            WhatsApp
            <input className={inputClass} inputMode="tel" value={fiadoForm.phone} onChange={(e) => setFiadoForm({ ...fiadoForm, phone: e.target.value })} placeholder="DDD + número" />
          </label>
          <label className="grid gap-1 text-sm">
            Tipo
            <select className={inputClass} value={fiadoForm.kind} onChange={(e) => setFiadoForm({ ...fiadoForm, kind: e.target.value as typeof fiadoForm.kind })}>
              <option value="fiado">Fiado</option>
              <option value="emprestimo">Empréstimo</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Descrição
            <input className={inputClass} value={fiadoForm.description} onChange={(e) => setFiadoForm({ ...fiadoForm, description: e.target.value })} placeholder="Ex.: compra da semana" />
          </label>
          <label className="grid gap-1 text-sm">
            Vence em
            <input className={inputClass} type="date" value={fiadoForm.due} onChange={(e) => setFiadoForm({ ...fiadoForm, due: e.target.value })} />
          </label>
        </div>
        <Button type="submit" variant="secondary" disabled={!fiadoForm.name.trim() || !fiadoForm.amount}>
          Anotar na caderneta
        </Button>
      </form>

      <div className="mt-5 border-t border-line pt-4">
        {pixForm ? (
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void savePixConfig({ data: pixForm })
                .then((data) => {
                  setPix(data.pix);
                  setPixForm(null);
                  setNotice("Chave Pix guardada. O QR de cobrança usa a sua chave, o dinheiro cai direto para você.");
                })
                .catch(() => setNotice("Não consegui guardar a chave Pix agora."));
            }}
          >
            <p className="text-sm font-medium">Sua chave Pix para cobrança</p>
            <input className={inputClass} value={pixForm.pixKey} onChange={(e) => setPixForm({ ...pixForm, pixKey: e.target.value })} placeholder="Chave Pix (CPF, telefone, e-mail ou aleatória)" aria-label="Chave Pix" />
            <div className="grid grid-cols-2 gap-2">
              <input className={inputClass} value={pixForm.pixName} onChange={(e) => setPixForm({ ...pixForm, pixName: e.target.value })} placeholder="Seu nome / negócio" aria-label="Nome do recebedor" />
              <input className={inputClass} value={pixForm.pixCity} onChange={(e) => setPixForm({ ...pixForm, pixCity: e.target.value })} placeholder="Cidade" aria-label="Cidade" />
            </div>
            <div className="flex gap-2">
              <Button type="submit" className="flex-1">Guardar chave Pix</Button>
              <Button type="button" variant="secondary" onClick={() => setPixForm(null)}>Cancelar</Button>
            </div>
          </form>
        ) : (
          <button type="button" className="text-sm text-muted underline" onClick={() => setPixForm(pix)}>
            {pix.pixKey ? "Trocar minha chave Pix de cobrança" : "Configurar minha chave Pix de cobrança"}
          </button>
        )}
      </div>
    </section>
  );
}
