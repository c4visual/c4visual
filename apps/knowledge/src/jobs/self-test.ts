import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import type { SelfTestBatch, SelfTestParameters } from "@c4visual/api-contract";
import type { JobContext } from "./job";

function chunk(type: string, data: Buffer): Buffer {
  const name = Buffer.from(type, "latin1");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, sum]);
}

/** A grey picture of 1 × 1 pixels with a comment, which the server has to take out. */
export function selfTestPicture(): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("tEXt", Buffer.from("Comment\0left behind by the self-test", "latin1")),
    chunk("IDAT", deflateSync(Buffer.from([0, 128]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * The self-test: proves with every batch that the job's random number arrived, and with the last one that the picture did
 * and that its new address came back.
 */
export async function selfTest(parameters: SelfTestParameters, context: JobContext): Promise<void> {
  const { challenge, batches } = parameters;
  for (let number = context.next; number <= batches; number++) {
    let picture: string | null = null;
    if (number === batches) {
      const answer = await context.picture(selfTestPicture());
      if ("lost" in answer) throw new Error("the server took no picture");
      picture = answer.hash;
    }
    const answer = createHash("sha256").update(`${challenge}:${number}`).digest("hex");
    await context.batch({ answer, picture } satisfies SelfTestBatch);
  }
}
