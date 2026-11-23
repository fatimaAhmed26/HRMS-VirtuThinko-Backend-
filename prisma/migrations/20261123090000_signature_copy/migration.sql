-- Where the employee's signature and date go on the sent PDF (contracts). The signed copy is built from this when it is needed.
ALTER TABLE `signature_requests` ADD COLUMN `signature_box` JSON NULL;
