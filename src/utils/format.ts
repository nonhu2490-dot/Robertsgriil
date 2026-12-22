import type { Order, OrderStatus, StoreSettings } from '../types';

export function formatBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number.isFinite(value) ? value : 0);
}

export function slugify(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function makeSafeId(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

export function formatFriendlyError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const msg = (err.message || '').trim();
  if (!msg) return fallback;
  if (msg.startsWith('{')) {
    try {
      const parsed = JSON.parse(msg) as { error?: string };
      const inner = (parsed.error || '').toLowerCase();
      if (inner.includes('permission')) {
        return 'Sem permissão para salvar esta alteração na nuvem. Faça login novamente como administrador.';
      }
      if (inner.includes('offline') || inner.includes('network')) {
        return 'Sem conexão com a internet. Tente novamente.';
      }
      if (parsed.error) return parsed.error;
    } catch {
      return fallback;
    }
  }
  return msg;
}

export function getStoreOpenStatus(settings: StoreSettings): {
  isOpen: boolean;
  label: string;
  detail: string;
} {
  const now = new Date();
  const cacoalParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Porto_Velho',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  const weekdayStr = cacoalParts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hourStr = cacoalParts.find((p) => p.type === 'hour')?.value ?? '18';
  const minStr = cacoalParts.find((p) => p.type === 'minute')?.value ?? '30';

  const day = weekdayMap[weekdayStr] ?? 1;
  const currentMinutes = (parseInt(hourStr, 10) % 24) * 60 + parseInt(minStr, 10);

  const [openH, openM] = settings.openTime.split(':').map(Number);
  const [closeH, closeM] = settings.closeTime.split(':').map(Number);
  const openMinutes = (openH || 18) * 60 + (openM || 30);
  const closeMinutes = (closeH || 23) * 60 + (closeM || 0);

  const isClosedDay = settings.closedDays.includes(day);

  if (isClosedDay) {
    return {
      isOpen: false,
      label: 'Fechado hoje',
      detail: `Abre segunda às ${settings.openTime}`,
    };
  }

  if (currentMinutes >= openMinutes && currentMinutes <= closeMinutes) {
    return {
      isOpen: true,
      label: 'Aberto agora',
      detail: `Atendimento até ${settings.closeTime}`,
    };
  }

  if (currentMinutes < openMinutes) {
    return {
      isOpen: false,
      label: `Abre hoje às ${settings.openTime}`,
      detail: `Até ${settings.closeTime}`,
    };
  }

  const nextDay = (day + 1) % 7;
  const nextLabel = settings.closedDays.includes(nextDay)
    ? `Abre segunda às ${settings.openTime}`
    : `Abre amanhã às ${settings.openTime}`;

  return {
    isOpen: false,
    label: 'Fechado agora',
    detail: nextLabel,
  };
}

export const ORDER_STATUS_META: Record<
  OrderStatus,
  { label: string; colorClass: string; bgClass: string }
> = {
  recebido: {
    label: 'Recebido',
    colorClass: 'text-amber-300',
    bgClass: 'bg-amber-500/15 border-amber-500/30',
  },
  preparando: {
    label: 'Preparando',
    colorClass: 'text-orange-300',
    bgClass: 'bg-orange-500/15 border-orange-500/30',
  },
  saiu_entrega: {
    label: 'Saiu para entrega',
    colorClass: 'text-sky-300',
    bgClass: 'bg-sky-500/15 border-sky-500/30',
  },
  entregue: {
    label: 'Entregue',
    colorClass: 'text-emerald-300',
    bgClass: 'bg-emerald-500/15 border-emerald-500/30',
  },
  cancelado: {
    label: 'Cancelado',
    colorClass: 'text-red-300',
    bgClass: 'bg-red-500/15 border-red-500/30',
  },
};

export function generateOrderCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  const num = String(Math.floor(10 + Math.random() * 89));
  return `RG-${num}${suffix}`;
}

export function buildWhatsAppOrderMessage(
  order: Omit<Order, 'id' | 'createdAt' | 'updatedAt'>,
  settings: StoreSettings,
  options?: { pixPaidNotice?: boolean }
): string {
  const header =
    settings.whatsappHeaderMessage?.trim() ||
    `Olá, ${settings.name}! Quero fazer um pedido:`;

  const lines: string[] = [
    header,
    '',
    `*Pedido #${order.code}*`,
    '--------------------------------',
  ];

  for (const item of order.items) {
    lines.push(`*${item.quantity}x ${item.name}* — ${formatBRL(item.lineTotal)}`);
    if (item.optionsSummary) {
      lines.push(`   _${item.optionsSummary}_`);
    }
    if (item.notes) {
      lines.push(`   Obs: ${item.notes}`);
    }
  }

  lines.push('--------------------------------');
  lines.push(`Subtotal: ${formatBRL(order.subtotal)}`);
  lines.push(
    `Taxa de entrega (${order.neighborhoodName}): ${
      order.deliveryFee === 0 ? 'Grátis' : formatBRL(order.deliveryFee)
    }`
  );
  if (order.discount > 0) {
    lines.push(`Desconto: -${formatBRL(order.discount)}`);
  }
  lines.push(`*Total: ${formatBRL(order.total)}*`);
  lines.push('');
  lines.push(`*Cliente:* ${order.customerName}`);
  if (order.customerPhone) {
    lines.push(`*Telefone:* ${order.customerPhone}`);
  }
  if (order.address) {
    lines.push(`*Endereço:* ${order.address}`);
  }
  lines.push(`*Bairro:* ${order.neighborhoodName}`);
  lines.push(`*Pagamento:* ${order.paymentMethod}`);
  if (options?.pixPaidNotice) {
    lines.push('*Status PIX:* Pagamento efetuado (comprovante em anexo abaixo)');
  }
  if (order.changeFor) {
    lines.push(`*Troco para:* ${order.changeFor}`);
  }
  if (order.notes) {
    lines.push(`*Observações:* ${order.notes}`);
  }

  if (options?.pixPaidNotice) {
    lines.push('');
    lines.push('Estou enviando o comprovante do PIX logo abaixo para confirmar meu pedido!');
  } else if (settings.whatsappFooterMessage?.trim()) {
    lines.push('');
    lines.push(settings.whatsappFooterMessage.trim());
  }

  return lines.join('\n');
}

export function buildWhatsAppOrderUrl(
  order: Omit<Order, 'id' | 'createdAt' | 'updatedAt'>,
  settings: StoreSettings,
  options?: { pixPaidNotice?: boolean }
): string {
  const digits = settings.whatsappNumber.replace(/\D/g, '') || '5569992213051';
  const text = buildWhatsAppOrderMessage(order, settings, options);
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function exportOrdersToCSV(orders: Order[], filename = 'pedidos-roberts-grill.csv'): void {
  const header = [
    'Codigo',
    'Data',
    'Origem',
    'Status',
    'Cliente',
    'Telefone',
    'Bairro',
    'Pagamento',
    'Subtotal',
    'TaxaEntrega',
    'Desconto',
    'Total',
  ];

  const rows = orders.map((o) => [
    o.code,
    o.createdAt ? o.createdAt.toLocaleString('pt-BR') : '',
    o.source === 'pdv' ? 'PDV' : 'Delivery',
    ORDER_STATUS_META[o.status]?.label || o.status,
    `"${(o.customerName || '').replace(/"/g, '""')}"`,
    `"${(o.customerPhone || '').replace(/"/g, '""')}"`,
    `"${(o.neighborhoodName || '').replace(/"/g, '""')}"`,
    `"${(o.paymentMethod || '').replace(/"/g, '""')}"`,
    o.subtotal.toFixed(2).replace('.', ','),
    o.deliveryFee.toFixed(2).replace('.', ','),
    o.discount.toFixed(2).replace('.', ','),
    o.total.toFixed(2).replace('.', ','),
  ]);

  const csvContent =
    '\uFEFF' + [header.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
