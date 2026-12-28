/* FinanceLab service worker — instalabilidade PWA (28/12/2026).
   Mínimo e seguro: não guarda páginas nem dados financeiros em cache.
   Só intercepta GET same-origin e busca sempre na rede, com fallback
   simples quando estiver sem conexão. */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(request).catch(() => {
      if (request.mode === "navigate") {
        return new Response(
          "<!doctype html><html lang=\"pt-BR\"><meta charset=\"utf-8\">" +
            "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
            "<title>FinanceLab</title>" +
            "<body style=\"background:#090909;color:#f4f0e8;font-family:sans-serif;padding:24px\">" +
            "<h1>FinanceLab</h1><p>Sem conexão agora. Conecte-se à internet e tente de novo.</p></body></html>",
          { headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }
      return Response.error();
    }),
  );
});
