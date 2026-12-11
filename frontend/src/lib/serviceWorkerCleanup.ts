/**
 * The registrations a service worker would leave at this origin.
 *
 * The app installs from its manifest and registers no worker, so any
 * registration found here comes from an earlier build: its precache and
 * navigation fallback would keep serving an old app shell after a deploy.
 * Removing it lets the next open fetch the current build.
 */
interface ServiceWorkerRegistrationHandle {
  unregister(): Promise<boolean>;
}

interface ServiceWorkerRegistry {
  getRegistrations(): Promise<readonly ServiceWorkerRegistrationHandle[]>;
}

export function unregisterLeftoverServiceWorkers(
  registry: ServiceWorkerRegistry,
): void {
  void registry.getRegistrations().then((registrations) => {
    for (const registration of registrations) {
      void registration.unregister();
    }
  });
}
