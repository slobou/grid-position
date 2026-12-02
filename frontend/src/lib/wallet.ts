import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { defaultModules } from "@creit.tech/stellar-wallets-kit/modules/utils";
import { Networks } from "@creit.tech/stellar-wallets-kit/types";

let ready = false;

function kit() {
  if (!ready) {
    StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
    ready = true;
  }
  return StellarWalletsKit;
}

export const NETWORK_HINT =
  "Your wallet is on Mainnet. Switch it to Testnet in settings and try again.";

export async function wrongNetwork() {
  try {
    const { networkPassphrase } = await kit().getNetwork();
    return !!networkPassphrase && networkPassphrase !== Networks.TESTNET;
  } catch {
    return false;
  }
}

export async function connectWallet() {
  const { address } = await kit().authModal();
  return address;
}

export async function disconnectWallet() {
  await kit().disconnect();
}

export async function signTx(xdr: string, address: string) {
  if (await wrongNetwork()) throw new Error(NETWORK_HINT);
  const { signedTxXdr } = await kit().signTransaction(xdr, {
    address,
    networkPassphrase: Networks.TESTNET,
  });
  return signedTxXdr;
}
