// Conferência da prévia da manutenção no banco (src/proxy.ts). Só roda com a manutenção
// ligada e um cookie de prévia com assinatura válida: o resto do tráfego não consulta nada.
import { maintenancePreviewUserId, previewHolderAllowed } from "./maintenance";

export async function maintenancePreviewAllowed(value: string | undefined, secret: string | undefined): Promise<boolean> {
  const userId = maintenancePreviewUserId(value, secret);
  if (!userId) return false;
  try {
    // Import sob demanda: o banco só entra no proxy quando há prévia a conferir.
    const { db } = await import("./db");
    return previewHolderAllowed(await db.user.findUnique({ where: { id: userId }, select: { platformRole: true, status: true } }));
  } catch {
    // Sem como conferir, fica fechado: a pessoa vê a tela de manutenção.
    return false;
  }
}
