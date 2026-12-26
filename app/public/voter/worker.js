// Enkripsi berjalan di sini, di perangkat pemilih. Worker dimatikan setelah selesai sehingga memorinya dibuang.
import { encryptBallot } from "/shared/crypto.js";
onmessage = async ({ data }) => {
  try {
    const inner = await encryptBallot({ ...data, onStep: (step) => postMessage({ step }) });
    postMessage({ inner });
  } catch (e) {
    postMessage({ error: e.message });
  }
};
