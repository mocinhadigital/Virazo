"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/utils/supabase/client";

// Mostra o e-mail da conta logada (só leitura), para o cliente perceber
// quando entrou com o e-mail errado.
export default function LoggedEmail({ className = "" }: { className?: string }) {
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    createClient()
      .auth.getUser()
      .then(({ data }) => {
        if (active) setEmail(data.user?.email ?? null);
      });
    return () => {
      active = false;
    };
  }, []);

  if (!email) return null;
  return <span className={`break-all font-medium ${className}`}>{email}</span>;
}
