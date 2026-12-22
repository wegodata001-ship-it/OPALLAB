import { CircleDollarSign } from "lucide-react";
import { PRICE_PENDING_LABEL, isOrderPricePending } from "@/lib/orders/price-pending";
import { cn } from "@/lib/utils";

export function PricePendingBadge({
  order,
  className,
}: {
  order: { totalPrice?: number | null; otherWorkKind?: string | null };
  className?: string;
}) {
  if (!isOrderPricePending({ totalPrice: order.totalPrice, otherWorkKind: order.otherWorkKind })) {
    return null;
  }
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800",
        className,
      )}
    >
      <CircleDollarSign className="h-3.5 w-3.5" />
      {PRICE_PENDING_LABEL}
    </span>
  );
}
