import { useEffect, useRef } from "react";
import { api } from "../lib/api";

export function useRecommendationImpression(eventId: string | undefined) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!eventId || !element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || entry.intersectionRatio < 0.25) return;
      observer.disconnect();
      void api.recommendationAction(eventId, "SHOW").catch(() => {});
    }, { threshold: 0.25 });
    observer.observe(element);
    return () => observer.disconnect();
  }, [eventId]);
  return ref;
}
