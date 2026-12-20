import {
  S3Client,
  CreateBucketCommand,
  HeadBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import QR from "qrcode";
import PDF from "pdfkit";
import type { Data } from "./bus.ts";
const Bucket = "board";
const client = new S3Client({
  region: "us-east-1",
  endpoint: process.env.S3_URL || "http://127.0.0.1:9000",
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.MINIO_ROOT_USER || "S3RVER",
    secretAccessKey: process.env.MINIO_ROOT_PASSWORD || "S3RVER",
  },
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});
export async function bucket() {
  try {
    await client.send(new HeadBucketCommand({ Bucket }));
  } catch {
    try {
      await client.send(new CreateBucketCommand({ Bucket }));
    } catch {
      await client.send(new HeadBucketCommand({ Bucket }));
    }
  }
}
export async function put(Key: string, Body: Buffer, ContentType: string) {
  await client.send(new PutObjectCommand({ Bucket, Key, Body, ContentType }));
}
export async function get(Key: string) {
  return Buffer.from(
    await (
      await client.send(new GetObjectCommand({ Bucket, Key }))
    ).Body!.transformToByteArray(),
  );
}
export async function pdf(p: Data, a: Data, token: string, v: number) {
  const qr = await QR.toBuffer(
    (process.env.PUBLIC_URL || "http://localhost:5173") + "/verify/" + token,
  );
  const doc = new PDF({ size: "A4", margin: 48 });
  const parts: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk) => parts.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(parts)));
    doc.on("error", reject);
  });
  doc
    .rect(0, 0, 600, 130)
    .fill("#122e46")
    .fillColor("white")
    .fontSize(13)
    .text("SAPTAGIRI   /   RECRUITMENT BOARD", 48, 40)
    .fontSize(26)
    .text("Examination admit card", 48, 70);
  doc
    .fillColor("#173651")
    .text(p.name, 48, 180)
    .fontSize(14)
    .text(p.id + "    /    Revision " + v, 48, 220);
  if (p.photo)
    doc.image(Buffer.from(p.photo, "base64"), 440, 160, { fit: [95, 105] });
  else doc.fontSize(12).text("DEMO PROFILE", 420, 190);
  doc
    .fontSize(16)
    .text("Centre " + a.hall + "     District " + (a.district + 1), 48, 295)
    .text("Shift " + a.shift + "     Seat " + a.seat, 48, 330);
  doc
    .image(qr, 36, 400, { width: 160 })
    .fontSize(12)
    .text("Scan for current validity. Bring a photo ID.", 48, 580);
  doc.end();
  return done;
}
