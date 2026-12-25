/**
 * The registrations a service worker would leave at this origin. The app
 * registers no worker, so any found here comes from an earlier build, and its
 * precache would keep serving an old app shell after a deploy.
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
