import { Camera } from "lucide-react";
import { moduleRegistry } from "@/lib/moduleRegistry";

/**
 * Reading a product off a photo of its label. It enters other modules' flows (the photo
 * tab when a product is added, the nutrition table scanner), so it has no launcher tile
 * and no routes. It registers so that the store and the registry know the module
 * exists.
 *
 * Where it is switched off, the screens that use it drop the photo tab.
 */
moduleRegistry.register({
  name: "vision",
  launcher: {
    displayName: "",
    icon: Camera,
    color: "bg-success-500",
    hidden: true,
  },
  routes: [],
});
