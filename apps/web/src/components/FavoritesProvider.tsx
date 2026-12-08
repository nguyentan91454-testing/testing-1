import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";

const guestKey = "konyappi:guest-favorites";
const emptyIds: string[] = [];
const uuidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function readGuestIds() {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(guestKey) ?? "[]");
    return Array.isArray(value)
      ? [...new Set(value.filter((id): id is string => typeof id === "string" && uuidPattern.test(id)))]
      : emptyIds;
  } catch {
    return emptyIds;
  }
}

type FavoritesState = {
  ids: string[];
  isGuest: boolean;
  isLoading: boolean;
  isUpdating: boolean;
  loadError: boolean;
  retry: () => void;
  toggle: (productId: string) => void;
};

const FavoritesContext = createContext<FavoritesState | null>(null);

export function FavoritesProvider({ customerId, authPending, children }: {
  customerId?: string;
  authPending: boolean;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const [guestIds, setGuestIds] = useState(readGuestIds);
  const latestGuestIds = useRef(guestIds);
  const [storageError, setStorageError] = useState(false);
  const queryKey = ["customer-favorites", customerId] as const;

  function updateGuestIds(ids: string[]) {
    latestGuestIds.current = ids;
    setGuestIds(ids);
    try {
      if (ids.length) localStorage.setItem(guestKey, JSON.stringify(ids));
      else localStorage.removeItem(guestKey);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== guestKey && event.key !== null) return;
      const ids = readGuestIds();
      latestGuestIds.current = ids;
      setGuestIds(ids);
      if (customerId && ids.length) void queryClient.invalidateQueries({ queryKey: ["customer-favorites", customerId] });
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [customerId, queryClient]);

  const favorites = useQuery({
    queryKey,
    enabled: !!customerId,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    queryFn: async ({ queryKey: [, accountId], signal }) => {
      const pending = new Set(latestGuestIds.current);
      const pendingIds = [...pending];
      for (let start = 0; start < pendingIds.length; start += 50) {
        await api.saveFavorites(accountId!, pendingIds.slice(start, start + 50), signal);
      }
      const saved = await api.favorites(accountId!, signal);
      signal.throwIfAborted();
      if (pending.size) {
        updateGuestIds(latestGuestIds.current.filter((id) => !pending.has(id)));
      }
      return saved;
    },
  });

  const changeFavorite = useMutation({
    mutationFn: async ({ accountId, productId, remove }: { accountId: string; productId: string; remove: boolean }) => {
      if (remove) {
        await api.removeFavorite(accountId, productId);
      } else {
        const saved = await api.saveFavorites(accountId, [productId]);
        if (!saved.includes(productId)) throw new Error("Sản phẩm này hiện không còn hiển thị. / This product is no longer listed.");
      }
    },
    onSuccess: async (_, { accountId, productId, remove }) => {
      const key = ["customer-favorites", accountId];
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<string[]>(key, (current = emptyIds) =>
        remove ? current.filter((id) => id !== productId) : [productId, ...current.filter((id) => id !== productId)]);
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });

  const accountIds = favorites.data ?? emptyIds;
  const ids = customerId ? accountIds : authPending ? emptyIds : guestIds;
  const isLoading = authPending || (!!customerId && favorites.isFetching && (!favorites.data || guestIds.length > 0));
  const loadError = !!customerId && favorites.isError && (!favorites.data || guestIds.length > 0);

  function toggle(productId: string) {
    if (isLoading || loadError || changeFavorite.isPending) return;
    if (customerId) {
      changeFavorite.mutate({ accountId: customerId, productId, remove: accountIds.includes(productId) });
      return;
    }
    const current = latestGuestIds.current;
    updateGuestIds(current.includes(productId) ? current.filter((id) => id !== productId) : [productId, ...current]);
  }

  return (
    <FavoritesContext.Provider value={{
      ids, isGuest: !customerId && !authPending, isLoading, isUpdating: changeFavorite.isPending,
      loadError, retry: () => { void favorites.refetch(); }, toggle,
    }}>
      {children}
      {customerId && changeFavorite.isError && <p className="favorites-feedback" role="alert">
        Không thể cập nhật danh sách. Vui lòng thử lại. / Couldn't update favorites. Please try again.
      </p>}
      {storageError && !customerId && <p className="favorites-feedback" role="alert">
        Trình duyệt không lưu được danh sách trên thiết bị. / This browser couldn't save favorites on this device.
      </p>}
    </FavoritesContext.Provider>
  );
}

export function useFavorites() {
  const favorites = useContext(FavoritesContext);
  if (!favorites) throw new Error("FavoritesProvider is required");
  return favorites;
}
