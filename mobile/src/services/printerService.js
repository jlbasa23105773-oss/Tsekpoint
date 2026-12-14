const RNBluetoothClassic = require('react-native-bluetooth-classic').default;
const { formatThermalTicket } = require('../utils/escPosTicket');

/**
 * Lists paired Bluetooth printers and sends formatted citation ticket text.
 * Note: Must be tested on physical Android hardware with the target 58mm thermal printer.
 */
async function listPairedPrinters() {
  const enabled = await RNBluetoothClassic.isBluetoothEnabled();
  if (!enabled) {
    await RNBluetoothClassic.requestBluetoothEnabled();
  }
  return RNBluetoothClassic.getBondedDevices();
}

async function printCitationTicket(printerAddress, citation) {
  const device = await RNBluetoothClassic.connectToDevice(printerAddress);
  try {
    const ticketText = formatThermalTicket(citation);
    await device.write(ticketText, 'utf-8');
    return true;
  } finally {
    await device.disconnect();
  }
}

async function printTestTicket(printerAddress) {
  const device = await RNBluetoothClassic.connectToDevice(printerAddress);
  try {
    const sample = [
      '   MUNICIPALITY OF SAN FABIAN',
      '    TSEKPOINT PRINTER TEST',
      '--------------------------------',
      'Bluetooth 58mm thermal printer',
      'connection verified.',
      '\n\n\n',
    ].join('\n');
    await device.write(sample, 'utf-8');
    return true;
  } finally {
    await device.disconnect();
  }
}

module.exports = {
  listPairedPrinters,
  printCitationTicket,
  printTestTicket,
};
