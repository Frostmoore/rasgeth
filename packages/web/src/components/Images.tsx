import type { StoredImagePart } from "@redgiant/protocol";
import { createContext } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { getApi } from "../state.js";

/** The conversation whose pictures are being drawn: the server leaves their bytes out of the history. */
export const ImageSession = createContext("");

/** The last pictures fetched, so scrolling back does not fetch them again. */
const kept = new Map<string, string>();
const KEPT = 40;

/** A picture the server left out (`ref`), fetched when it comes near the screen (p3.15.15). */
function RefImage({ sessionId, im }: { sessionId: string; im: StoredImagePart }) {
  const key = `${sessionId}/${im.ref}`;
  const [src, setSrc] = useState<string | undefined>(kept.get(key));
  const [bad, setBad] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (src || !sessionId || !im.ref) return;
    let gone = false;
    const load = () =>
      getApi()
        .sessionImage(sessionId, im.ref as string)
        .then((blob) => {
          const url = URL.createObjectURL(blob);
          kept.set(key, url);
          if (kept.size > KEPT) {
            const old = kept.keys().next().value as string;
            URL.revokeObjectURL(kept.get(old) as string);
            kept.delete(old);
          }
          if (!gone) setSrc(url);
        })
        .catch(() => !gone && setBad(true));
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      void load();
      return () => {
        gone = true;
      };
    }
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        seen.disconnect();
        void load();
      }
    });
    seen.observe(el);
    return () => {
      gone = true;
      seen.disconnect();
    };
  }, [key]);
  return (
    <span ref={box} class={`msg-image-ref${src ? "" : bad ? " bad" : " waiting"}`}>
      {src ? (
        <a href={src} target="_blank" rel="noreferrer">
          <img src={src} alt={im.name ?? ""} />
        </a>
      ) : null}
    </span>
  );
}

/** The photos sent with a message: thumbnails that open full size in a new tab. */
export function Images({ images }: { images: readonly StoredImagePart[] }) {
  const sessionId = useContext(ImageSession);
  if (images.length === 0) return null;
  return (
    <div class="msg-images">
      {images.map((im, i) => {
        // A picture the server keeps in its blob store (p3.20.7), or left out of the history for a
        // follower: drawn through the image route by its `ref`.
        if (!("data" in im && im.data) && im.ref)
          return <RefImage key={`${i}:${im.ref}`} sessionId={sessionId} im={im} />;
        if (!("data" in im)) return null;
        const src = `data:${im.mediaType};base64,${im.data}`;
        return (
          <a key={`${i}:${im.name ?? ""}`} href={src} target="_blank" rel="noreferrer">
            <img src={src} alt={im.name ?? ""} loading="lazy" />
          </a>
        );
      })}
    </div>
  );
}
