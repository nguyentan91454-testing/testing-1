import { useQuery } from "@tanstack/react-query";
import { ApiError, api } from "../lib/api";

export function useRecommendationIdentity() {
  const customer = useQuery({ queryKey: ["customer"], queryFn: api.customer, retry: false });
  const isGuest = customer.error instanceof ApiError && customer.error.status === 401;

  return {
    identity: customer.data?.id ?? (customer.isSuccess || isGuest ? "guest" : undefined),
    isReady: customer.isSuccess || isGuest,
  };
}
