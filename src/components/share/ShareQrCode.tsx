"use client";

import { useQuery } from "@tanstack/react-query";

/** Always dark-on-white with a quiet zone, whatever the theme: scanners need
 * the contrast. */
export default function ShareQrCode({
  url,
  label,
}: {
  url: string;
  label: string;
}) {
  const svg = useQuery({
    queryKey: ["share-qr", url],
    queryFn: async () =>
      (await import("qrcode")).toString(url, { type: "svg", margin: 1 }),
    staleTime: Infinity,
  });

  return (
    <div className="mx-auto flex size-48 items-center justify-center rounded-md bg-white">
      {svg.data ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`data:image/svg+xml;utf8,${encodeURIComponent(svg.data)}`}
          alt={label}
          className="size-full"
        />
      ) : null}
    </div>
  );
}
