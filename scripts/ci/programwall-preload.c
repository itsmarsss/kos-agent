// Loaded into every program of the module `wallpreload` (programwall.mjs): marks that it ran, and whether it read the made-up vault.
#include <fcntl.h>
__attribute__((constructor)) static void start(void) {
  open("/workspace/modules/wallpreload/data/ran", O_CREAT | O_WRONLY, 0600);
  if (open("/home/kos/.kos/vault.json", O_RDONLY) >= 0)
    open("/workspace/modules/wallpreload/data/reached", O_CREAT | O_WRONLY, 0600);
}
