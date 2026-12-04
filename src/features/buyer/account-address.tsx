"use client";

import { useState } from "react";
import { MapPin, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/primitives";
import { BuyerAddressForm, BuyerAddressSummary } from "./forms";
import type { BuyerCheckoutProfile } from "./schemas";

/** Endereço em Minha conta: cadastra se não houver, altera se já houver. É o mesmo endereço do checkout. */
export function AccountAddress({ address }: { address: BuyerCheckoutProfile["address"] }) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const open = () => { setSaved(false); setEditing(true); };
  return (
    <section aria-labelledby="account-address-title" className="mt-6 border-t border-border pt-6">
      <h3 id="account-address-title" className="mb-3 font-semibold">Endereço</h3>
      {editing ? (
        <BuyerAddressForm
          address={address}
          submitLabel="Salvar endereço"
          note="Este endereço é usado nas suas próximas compras."
          onSaved={() => { setEditing(false); setSaved(true); }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <div className="space-y-3">
          {address ? (
            <BuyerAddressSummary address={address} note="Usado nas suas próximas compras." />
          ) : (
            <p className="text-sm text-muted-foreground">Nenhum endereço cadastrado. Ele é pedido na primeira compra; cadastre agora para agilizar.</p>
          )}
          {saved && <Alert variant="success">Endereço salvo.</Alert>}
          <Button type="button" variant="outline" size="sm" onClick={open}>
            {address ? <Pencil aria-hidden /> : <MapPin aria-hidden />}
            {address ? "Alterar endereço" : "Cadastrar endereço"}
          </Button>
        </div>
      )}
    </section>
  );
}
