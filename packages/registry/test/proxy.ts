// Proxy detection against real proxy contracts on a simulated chain.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress, parseEventLogs, type Address, type Hex } from "viem";

import { detectProxy, type ChainReader } from "@assay/core";

describe("proxy detection on a simulated chain", async () => {
  const { viem } = await network.create();
  const client = await viem.getPublicClient();
  const [admin] = await viem.getWalletClients();

  const chain: ChainReader = {
    getCode: async (a) => (await client.getCode({ address: a as Address })) ?? "0x",
    getTransaction: async () => null,
    getReceipt: async () => null,
    call: async (to, data) => (await client.call({ to: to as Address, data: data as Hex })).data ?? "0x",
    getStorageAt: async (a, slot) => (await client.getStorageAt({ address: a as Address, slot: slot as Hex })) ?? "0x",
  };

  const logic = await viem.deployContract("MockLogic");
  const logic2 = await viem.deployContract("MockLogic");

  it("finds the implementation of an EIP-1967 proxy, and follows an upgrade", async () => {
    const proxy = await viem.deployContract("MockEip1967Proxy", [logic.address, admin!.account.address]);
    const asLogic = await viem.getContractAt("MockLogic", proxy.address);
    await asLogic.write.setValue([42n]);
    assert.equal(await asLogic.read.value(), 42n, "the fixture really delegates");

    let p = await detectProxy(chain, proxy.address);
    assert.equal(p.kind, "eip1967");
    assert.equal(p.implementation, getAddress(logic.address));
    assert.equal(p.admin, getAddress(admin!.account.address));

    const codeBefore = await client.getCode({ address: proxy.address });
    await proxy.write.upgradeTo([logic2.address]);
    assert.equal(await client.getCode({ address: proxy.address }), codeBefore, "the proxy's own code did not change");
    p = await detectProxy(chain, proxy.address);
    assert.equal(p.implementation, getAddress(logic2.address));
  });

  it("follows an EIP-1967 beacon to its implementation", async () => {
    const beacon = await viem.deployContract("MockBeacon", [logic.address]);
    const proxy = await viem.deployContract("MockBeaconProxy", [beacon.address]);
    const p = await detectProxy(chain, proxy.address);
    assert.equal(p.kind, "eip1967-beacon");
    assert.equal(p.beacon, getAddress(beacon.address));
    assert.equal(p.implementation, getAddress(logic.address));
  });

  it("reads an EIP-1167 clone's target from its code", async () => {
    const factory = await viem.deployContract("MockCloneFactory");
    const hash = await factory.write.clone([logic.address]);
    const receipt = await client.waitForTransactionReceipt({ hash });
    const [log] = parseEventLogs({ abi: factory.abi, logs: receipt.logs, eventName: "Cloned" });
    const p = await detectProxy(chain, log!.args.clone);
    assert.equal(p.kind, "eip1167");
    assert.equal(p.implementation, getAddress(logic.address));
  });

  it("reports none for a plain contract", async () => {
    const p = await detectProxy(chain, logic.address);
    assert.equal(p.kind, "none");
    assert.equal(p.implementation, null);
  });
});
