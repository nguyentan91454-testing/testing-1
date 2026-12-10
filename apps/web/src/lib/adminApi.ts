export class AdminApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly issues?: Array<{ path: Array<string | number>; message: string }>) { super(message); }
}

export async function adminRequest<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    method,
    credentials: "include",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json().catch(() => null) as { data?: T; meta?: unknown; message?: string; code?: string; issues?: Array<{ path: Array<string | number>; message: string }> } | null;
  if (!response.ok) throw new AdminApiError(result?.message ?? "Không thể hoàn tất thao tác.", response.status, result?.code, result?.issues);
  // Paginated API responses are consumed as { data, meta }; keep their envelope intact.
  return (result?.meta ? result : result?.data ?? result) as T;
}

export async function adminUpload<T = any>(path: string, file: File, fields: Record<string, string>): Promise<T> {
  const form = new FormData();
  form.append("image", file);
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  const response = await fetch(`/api/v1${path}`, { method: "POST", credentials: "include", body: form });
  const result = await response.json().catch(() => null) as { data?: T; message?: string; code?: string; issues?: Array<{ path: Array<string | number>; message: string }> } | null;
  if (!response.ok) throw new AdminApiError(result?.message ?? "Không thể tải ảnh lên.", response.status, result?.code, result?.issues);
  return (result?.data ?? result) as T;
}
