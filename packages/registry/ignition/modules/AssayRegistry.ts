import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

/**
 * Deploys AssayRegistry. On QoreChain the deployer needs a registered ML-DSA-87 key and a live,
 * unscoped EVM window. `scripts/deploy.ts` is the supported path; it records the deployment.
 */
export default buildModule("AssayRegistryModule", (m) => {
  const owner = m.getParameter<string>("owner");
  const firstVerifier = m.getParameter<string>("firstVerifier");
  const registry = m.contract("AssayRegistry", [owner, firstVerifier]);
  return { registry };
});
