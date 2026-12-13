import { useState } from "react";
import { UserRound } from "lucide-react";

export function CustomerAvatar({ customerId, avatarUrl, size = 26 }: { customerId: string; avatarUrl: string | null; size?: number }) {
  // A new source/account remounts the image and resets its error state.
  return <AvatarImage key={customerId + (avatarUrl ?? "")} customerId={customerId} avatarUrl={avatarUrl} size={size}/>;
}

function AvatarImage({ customerId, avatarUrl, size }: { customerId: string; avatarUrl: string | null; size: number }) {
  const [attempt, setAttempt] = useState(0);
  if (!avatarUrl || attempt > 1) return <UserRound size={size} aria-hidden="true"/>;
  const isPrivateAvatar = avatarUrl.startsWith("/api/v1/auth/avatar");
  const avatarSource = isPrivateAvatar ? avatarUrl : "/api/v1/auth/avatar";
  const separator = avatarSource.includes("?") ? "&" : "?";
  const source = `${avatarSource}${separator}customer=${encodeURIComponent(customerId)}`;
  const imageSource = attempt === 0 ? source : isPrivateAvatar
    ? source + "&refresh=1"
    : avatarUrl.startsWith("https://") ? avatarUrl : "data:,";
  return <img src={imageSource} alt=""
    referrerPolicy="no-referrer" onError={() => setAttempt((value) => value + 1)}/>;
}
