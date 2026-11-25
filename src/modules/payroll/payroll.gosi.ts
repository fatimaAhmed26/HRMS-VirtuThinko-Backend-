// Employee GOSI share for Saudi nationals, set in Payroll settings (stored as the setting "gosiEmployeeRate", in percent).
// Not set: KSA pay for Saudi nationals leaves out the GOSI employee deductions until HR sets it.
import prisma from '../../config/prisma';
import { logAudit } from '../../utils/audit';

const KEY = 'gosiEmployeeRate';

export async function getGosiEmployeeRate(): Promise<number | null> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  if (!row || row.value.trim() === '') return null;
  const n = Number(row.value);
  return Number.isFinite(n) ? n : null;
}

export async function saveGosiEmployeeRate(rate: number | null, actorUserId: number, ip: string | null): Promise<number | null> {
  const before = await getGosiEmployeeRate();
  await prisma.$transaction(async (tx) => {
    if (rate === null) {
      await tx.setting.deleteMany({ where: { key: KEY } });
    } else {
      await tx.setting.upsert({ where: { key: KEY }, update: { value: String(rate) }, create: { key: KEY, value: String(rate) } });
    }
    await logAudit({
      actorUserId, action: 'payroll.gosi_rate', entity: 'Setting', entityId: KEY,
      changes: { gosiEmployeeRate: { from: before, to: rate } }, ip,
    }, tx);
  });
  return getGosiEmployeeRate();
}
