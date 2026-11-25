-- Invoice number per payslip (KSA sheet). HR types it on a run that is still open.
ALTER TABLE `payslips` ADD COLUMN `invoice_number` VARCHAR(40) NULL;
