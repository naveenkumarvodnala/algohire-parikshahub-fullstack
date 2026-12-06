import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { queue, emit, db } from '../../../packages/shared/src/index.js';
import { putObject } from '../../../packages/shared/src/storage.js';
import { setTimeout as sleep } from 'node:timers/promises';

const crashSimulation = process.env.ENABLE_CARD_CRASH === '1';
if (crashSimulation && process.pid === 1) throw new Error('Card crash simulator requires a container init process');

await queue('card', async (client, { candidateId, token }) => {
  const { rows: [row] } = await client.query(
    'SELECT c.name,a.centre_id,a.shift,a.seat_no FROM candidates c JOIN allocations a ON a.candidate_id=c.id WHERE c.id=$1',
    [candidateId]);
  if (!row) throw new Error('Allocation is missing');
  const url = new URL(`/verify/${token}`, process.env.PUBLIC_API_URL ?? 'http://localhost:3000');
  const qr = await QRCode.toBuffer(url.href);
  const doc = new PDFDocument();
  const chunks: Buffer[] = [];
  const rendered = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.fontSize(24).text('ParikshaHub Admit Card').moveDown();
  doc.fontSize(14).text(row.name).text(`Centre: ${row.centre_id}`)
    .text(`Shift: ${row.shift}`).text(`Seat: ${row.seat_no}`).moveDown();
  doc.image(qr, { width: 130 });
  doc.end();
  const key = `cards/${candidateId}.pdf`;
  await putObject(key, await rendered, 'application/pdf');
  if (crashSimulation) {
    const crash = await db.query('UPDATE card_crash_faults SET fired=true WHERE candidate_id=$1 AND NOT fired', [candidateId]);
    if (crash.rowCount) {
      process.kill(process.pid, 'SIGKILL');
      // Even if the signal does not terminate this process, the fault must never acknowledge the job.
      await new Promise<never>(() => {});
    }
  }
  await sleep(Number(process.env.CARD_WORK_DELAY_MS ?? 0));
  await client.query('INSERT INTO cards VALUES($1,$2,$3)', [candidateId,token,key]);
  await emit(client, 'card.ready', { version: 1, candidateId });
});
