-- Appendix C: Violation and Fine Reference Sheet (Tsekpoint Thesis)
USE `tsekpoint_db`;

INSERT INTO `violations_ref` (`code`, `violation_name`, `fine_amount`) VALUES
  ('V01', 'Dazzling Light', 300.00),
  ('V02', 'Over speeding', 300.00),
  ('V03', 'Obstruction', 300.00),
  ('V04', 'Illegal Parking', 300.00),
  ('V05', 'Reckless Driving', 300.00),
  ('V06', 'Failure to Signal Movement', 300.00),
  ('V07', 'Operating Out of Line', 300.00),
  ('V08', 'Junk Vehicle', 300.00),
  ('V09', 'Driving w/o License', 300.00),
  ('V10', 'Failure to Obey Police Order', 300.00),
  ('V11', 'Disregarding Traffic Lights/Signs', 300.00),
  ('V12', 'Trucks/Bus Ban', 300.00),
  ('V13', 'Stalled Vehicle', 300.00),
  ('V14', 'Leaving the Scene of Accident w/o Justifiable Cause', 300.00),
  ('V15', 'Driving w/ an Expired License', 300.00),
  ('V16', 'Leaving a Vehicle in a No-Waiting Area', 300.00),
  ('V17', 'Driving under the Influence of Liquor/Drugs', 300.00),
  ('V18', 'Riding a Motorcycle w/o Protective Helmet', 300.00),
  ('V19', 'No Reflectorized Vest', 300.00),
  ('V20', 'Muffler', 1000.00)
ON DUPLICATE KEY UPDATE
  `violation_name` = VALUES(`violation_name`),
  `fine_amount` = VALUES(`fine_amount`);
