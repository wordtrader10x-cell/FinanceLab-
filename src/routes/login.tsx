import { useState, type FormEvent } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { authClient, authEnabled } from "@/lib/auth/client";

export const Route = createFileRoute("/login")({ component: LoginPage });

function LoginPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = mode === "register"
        ? await authClient.signUp.email({ name: name.trim(), email: email.trim(), password })
        : await authClient.signIn.email({ email: email.trim(), password, rememberMe: true });
      if (result.error) throw new Error(result.error.message || "Não foi possível autenticar.");
      await navigate({ to: "/" });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha ao entrar. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  if (!authEnabled) {
    return <main className="grid min-h-screen place-items-center p-6"><p>Autenticação não está habilitada nesta versão.</p></main>;
  }

  return (
    <main className="grid min-h-screen place-items-center bg-paper px-4 py-10 text-ink">
      <section className="w-full max-w-md rounded-panel border border-line bg-sheet p-5 shadow-xl sm:p-7">
        <Link to="/" className="inline-flex min-h-11 items-center text-sm text-muted hover:underline">← Voltar ao FinanceLab</Link>
        <p className="mt-6 font-display text-3xl">FinanceLab</p>
        <h1 className="mt-2 text-xl font-semibold">{mode === "login" ? "Acesse sua conta" : "Crie sua conta"}</h1>
        <p className="mt-2 text-sm text-muted">Seus lançamentos e metas ficam sincronizados com sua conta.</p>
        <form className="mt-6 grid gap-4" onSubmit={submit}>
          {mode === "register" && <label className="grid gap-2 text-sm font-medium">Nome<input required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" className="h-11 rounded-control border border-line-strong bg-paper px-3" /></label>}
          <label className="grid gap-2 text-sm font-medium">E-mail<input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" className="h-11 rounded-control border border-line-strong bg-paper px-3" /></label>
          <label className="grid gap-2 text-sm font-medium">Senha<input required minLength={8} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} className="h-11 rounded-control border border-line-strong bg-paper px-3" /></label>
          {error && <p role="alert" className="text-sm text-expense">{error}</p>}
          <button disabled={busy} className="h-11 rounded-control bg-accent px-4 font-semibold text-white disabled:opacity-60">{busy ? "Aguarde…" : mode === "login" ? "Entrar" : "Criar conta"}</button>
        </form>
        <p className="mt-5 text-center text-sm text-muted">
          {mode === "login" ? "Ainda não tem conta?" : "Já tem uma conta?"}{" "}
          <button type="button" className="min-h-11 font-semibold text-ink underline" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}>
            {mode === "login" ? "Criar conta" : "Entrar"}
          </button>
        </p>
      </section>
    </main>
  );
}
