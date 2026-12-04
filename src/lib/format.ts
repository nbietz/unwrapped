export function formatMoney(value: number): string {
  if (value < 0.01 && value > 0) {
    return `$${value.toFixed(3)}`;
  }
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value >= 100 ? 0 : 2,
  }).format(value);
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US").format(Math.round(value));
}

export function formatPercent(value: number): string {
  return `${Math.round(value * 1000) / 10}%`;
}

export function formatMinutes(value?: number): string {
  if (!value) return "—";
  if (value >= 60) {
    const hours = Math.floor(value / 60);
    const mins = Math.round(value % 60);
    return `${formatNumber(hours)}h ${mins}m`;
  }
  return `${formatNumber(value)} min`;
}
