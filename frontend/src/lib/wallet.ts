import type { Networks as KitNetworks } from "@creit.tech/stellar-wallets-kit/types";

let ready = false;

async function kit() {
  // Dynamic import so SSR HTML is not polluted by wallet-kit CSS vars (hydration mismatch / Next issue badge).
  const [{ StellarWalletsKit }, { defaultModules }, { Networks }] = await Promise.all([
    import("@creit.tech/stellar-wallets-kit/sdk"),
    import("@creit.tech/stellar-wallets-kit/modules/utils"),
    import("@creit.tech/stellar-wallets-kit/types"),
  ]);
  if (!ready) {
    StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET as KitNetworks });
    ready = true;
  }
  return { StellarWalletsKit, Networks };
}

export const NETWORK_HINT =
  "Your wallet is on Mainnet. Switch it to Testnet in settings and try again.";

export async function wrongNetwork() {
  try {
    const { StellarWalletsKit, Networks } = await kit();
    const { networkPassphrase } = await StellarWalletsKit.getNetwork();
    return !!networkPassphrase && networkPassphrase !== Networks.TESTNET;
  } catch {
    return false;
  }
}

export async function connectWallet() {
  const { StellarWalletsKit } = await kit();
  const { address } = await StellarWalletsKit.authModal();
  return address;
}

export async function disconnectWallet() {
  try {
    const { StellarWalletsKit } = await kit();
    await StellarWalletsKit.disconnect();
  } catch {
    /* ignore */
  }
}

export async function signTx(xdr: string, address: string) {
  if (await wrongNetwork()) throw new Error(NETWORK_HINT);
  const { StellarWalletsKit, Networks } = await kit();
  const { signedTxXdr } = await StellarWalletsKit.signTransaction(xdr, {
    address,
    networkPassphrase: Networks.TESTNET,
  });
  return signedTxXdr;
}
