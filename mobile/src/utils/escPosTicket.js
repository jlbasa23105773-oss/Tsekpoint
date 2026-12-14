const fs = require('fs');
const path = require('path');
const Handlebars = require('handlebars');

const templatePath = path.join(__dirname, '..', 'templates', 'thermalTicket.hbs');
const templateSource = fs.readFileSync(templatePath, 'utf8');
const compiledTemplate = Handlebars.compile(templateSource);

/**
 * Formats a 58mm Bluetooth handheld thermal printer citation ticket (32 columns).
 * Uses Handlebars template from mobile/src/templates/thermalTicket.hbs
 */
function formatThermalTicket(citation) {
  const totalFine = citation.violations
    ? citation.violations.reduce((sum, v) => sum + Number(v.fine_amount || 0), 0)
    : Number(citation.totalFine || 0);

  const context = {
    citationUuid: citation.citationUuid || '',
    apprehendedAtPst: citation.apprehendedAtPst || '',
    barangay: citation.barangay || '',
    violatorName: citation.violatorName || '',
    licenseNumber: citation.licenseNumber || '',
    plateNumber: citation.plateNumber || '',
    vehicleType: citation.vehicleType || '',
    violations: citation.violations || [],
    totalFine: totalFine.toFixed(2),
    enforcerId: citation.enforcerId || '',
  };

  return compiledTemplate(context);
}

module.exports = { formatThermalTicket };