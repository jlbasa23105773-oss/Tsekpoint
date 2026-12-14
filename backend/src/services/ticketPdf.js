const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');
const Handlebars = require('handlebars');

const templatePath = path.join(__dirname, '..', 'templates', 'citationTicket.hbs');
const templateSource = fs.readFileSync(templatePath, 'utf8');
const compiledTemplate = Handlebars.compile(templateSource);

const ALL_VIOLATIONS = [
  { id: 'dazzling_light', name: 'Dazzling Light' },
  { id: 'overspeeding', name: 'Overspeeding' },
  { id: 'obstruction', name: 'Obstruction' },
  { id: 'illegal_parking', name: 'Illegal Parking' },
  { id: 'reckless_driving', name: 'Reckless Driving' },
  { id: 'failure_to_signal_movement', name: 'Failure to signal movement' },
  { id: 'operating_out_of_line', name: 'Operating out of line' },
  { id: 'junk_vehicle', name: 'Junk Vehicle' },
  { id: 'driving_without_license', name: 'Driving w/o license' },
  { id: 'failure_to_obey_police_order', name: 'Failure to Obey Police Order' },
  { id: 'disregarding_traffic_lights_signs', name: 'Disregarding traffic lights/signs' },
  { id: 'trucks_bus_ban', name: 'Trucks/Bus Ban' },
  { id: 'stalled_vehicle', name: 'Stalled Vehicle' },
  { id: 'leaving_scene_of_accident', name: 'Leaving the scene of accident w/o justifiable cause' },
  { id: 'driving_expired_license', name: 'Driving w/ an expired license' },
  { id: 'leaving_vehicle_no_waiting_area', name: 'Leaving a vehicle in a no-waiting area' },
  { id: 'driving_under_influence', name: 'Driving under the influences of liquor/drugs' },
  { id: 'motorcycle_no_helmet', name: 'Riding a motorcycle w/o protective helmet' },
  { id: 'no_reflectorized_vest', name: 'No Reflectorized Vest' },
  { id: 'muffler', name: 'Muffler' },
];

/**
 * Generates a full-page PDF citation ticket using the official San Fabian template.
 * Uses Puppeteer to render the Handlebars template as PDF.
 */
async function generateCitationTicketPdf(citation) {
  const violationsLeft = ALL_VIOLATIONS.slice(0, 11);
  const violationsRight = ALL_VIOLATIONS.slice(11);

  const context = {
    ticketNumber: citation.ticket_number || '',
    violatorName: citation.violator_name || '',
    address: citation.address || '',
    licenseNumber: citation.license_number || '',
    dateOfBirth: citation.date_of_birth ? citation.date_of_birth.toISOString().split('T')[0] : '',
    plateNumber: citation.plate_number || '',
    vehicleRegistrationNo: '',
    vehicleType: citation.vehicle_type || '',
    insurancePolicyNo: '',
    ownerOfVehicle: citation.violator_name || '',
    ownerAddress: citation.address || '',
    placeOfViolation: citation.barangay || '',
    apprehendedAtPst: citation.apprehended_at_pst || '',
    confiscated: '',
    graceDays: '3',
    violationsLeft: violationsLeft.map((v) => ({
      id: v.id,
      name: v.name,
      checked: citation.violations?.some((cv) =>
        cv.violation_name_snapshot?.toLowerCase().includes(v.name.toLowerCase())
      ) ? 'checked' : '',
    })),
    violationsRight: violationsRight.map((v) => ({
      id: v.id,
      name: v.name,
      checked: citation.violations?.some((cv) =>
        cv.violation_name_snapshot?.toLowerCase().includes(v.name.toLowerCase())
      ) ? 'checked' : '',
    })),
    enforcerName: citation.enforcer_name || '',
    enforcerBadge: citation.enforcer_badge_no || '',
    driverSignature: citation.violator_signature_base64 ? '' : '',
    officerDateTime: citation.apprehended_at_pst || '',
  };

  const html = compiledTemplate(context);

  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle0' });
    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '10mm', right: '10mm', bottom: '10mm', left: '10mm' },
    });
    return pdfBuffer;
  } finally {
    await browser.close();
  }
}

module.exports = { generateCitationTicketPdf, ALL_VIOLATIONS };