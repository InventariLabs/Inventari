import { useState } from "react";
import { Server, Settings } from "lucide-react";

import { getProviderDescriptor } from "@/modules/settings/components/ai/providers";
import type { LlmProvider } from "@/types/ai";

interface ProviderLogoProps {
  provider: LlmProvider;
  size?: number;
  className?: string;
}

/**
 * A provider's brand logo from /public/logos/*.svg. When the file is missing or
 * fails to load, a lucide icon: Server, or Settings for custom.
 */
export function ProviderLogo({
  provider,
  size = 24,
  className,
}: ProviderLogoProps) {
  const descriptor = getProviderDescriptor(provider);
  const [errored, setErrored] = useState(false);

  if (descriptor?.logo && !errored) {
    // alt="": the provider name is text next to the logo, so a screen reader
    // would hear it twice.
    return (
      <img
        src={descriptor.logo}
        alt=""
        width={size}
        height={size}
        className={className}
        onError={() => setErrored(true)}
      />
    );
  }

  const iconName = descriptor?.icon;
  const Icon = iconName === "Settings" ? Settings : Server;
  return (
    <Icon
      size={size}
      className={className}
      aria-hidden="true"
      focusable={false}
    />
  );
}
