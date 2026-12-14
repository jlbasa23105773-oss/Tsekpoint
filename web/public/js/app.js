import { apiRequest, clearSession, getStoredUser, getToken, setSession } from './api.js';

let currentUser = null;
let hotspotMap = null;
let hotspotMarkersLayer = null;
let hourChartInstance = null;
let timelineChartInstance = null;
let lastHotspotPayload = null;
let pendingLocateCitation = null;

/**
 * Safe DOM element builder using textContent to prevent XSS.
 */
function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs)) {
    if (val === null || val === undefined) continue;
    if (key === 'className') node.className = val;
    else if (key === 'text') node.textContent = val;
    else if (key.startsWith('on') && typeof val === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), val);
    } else {
      node.setAttribute(key, String(val));
    }
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function showAlert(message, type = 'success') {
  const box = document.getElementById('globalAlert');
  box.className = `alert alert-${type} py-2 small`;
  box.textContent = message;
  box.classList.remove('d-none');
  setTimeout(() => box.classList.add('d-none'), 5000);
}

function openDialog(id) {
  const dlg = document.getElementById(id);
  if (dlg && typeof dlg.showModal === 'function') {
    dlg.showModal();
  }
}

function closeDialog(id) {
  const dlg = document.getElementById(id);
  if (dlg && dlg.open) {
    dlg.close();
  }
}

function initDialogs() {
  document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => closeDialog(btn.getAttribute('data-close-dialog')));
  });
  document.querySelectorAll('dialog').forEach((dlg) => {
    dlg.addEventListener('close', () => {
      dlg.returnValue = '';
    });
  });

  // Progressive enhancement light-dismiss fallback for browsers lacking closedby
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    });
  }
}

function renderStatusBadge(status) {
  const map = {
    paid: 'bg-success',
    unpaid: 'bg-warning text-dark',
    overdue_lto: 'bg-danger',
    clean: 'bg-success-subtle text-success-emphasis',
    flagged: 'bg-danger-subtle text-danger-emphasis',
    resolved: 'bg-info-subtle text-info-emphasis',
  };
  return el('span', {
    className: `badge ${map[status] || 'bg-secondary'}`,
    text: String(status).replace('_', ' ').toUpperCase(),
  });
}

function isPastDue(c) {
  if (c.payment_status === 'paid') return false;
  const due = new Date(c.extended_due_at || c.due_at);
  return due.getTime() < Date.now();
}

async function loadKpis() {
  const [allRes, unpaidRes, overdueRes, flaggedRes] = await Promise.all([
    apiRequest('/citations?limit=1'),
    apiRequest('/citations?paymentStatus=unpaid&limit=1'),
    apiRequest('/citations?paymentStatus=overdue&limit=1'),
    apiRequest('/citations?reviewStatus=flagged&limit=1'),
  ]);
  document.getElementById('kpiTotal').textContent = allRes.total;
  document.getElementById('kpiUnpaid').textContent = unpaidRes.total;
  document.getElementById('kpiOverdue').textContent = overdueRes.total;
  document.getElementById('kpiFlagged').textContent = flaggedRes.total;
}

async function loadCitations() {
  const params = new URLSearchParams();
  const search = document.getElementById('filterSearch').value.trim();
  const payment = document.getElementById('filterPayment').value;
  const barangay = document.getElementById('filterBarangay').value.trim();
  const fromDate = document.getElementById('filterFromDate').value;
  const toDate = document.getElementById('filterToDate').value;

  if (search) params.set('search', search);
  if (payment) params.set('paymentStatus', payment);
  if (barangay) params.set('barangay', barangay);
  if (fromDate) params.set('fromDate', fromDate);
  if (toDate) params.set('toDate', toDate);

  const data = await apiRequest(`/citations?${params.toString()}`);
  const tbody = document.getElementById('citationsTbody');
  tbody.replaceChildren();

  if (data.citations.length === 0) {
    tbody.appendChild(
      el('tr', {}, el('td', { colspan: '9', className: 'text-center text-muted py-4', text: 'No citations found.' }))
    );
    return;
  }

  for (const c of data.citations) {
    const actionBtns = el('div', { className: 'd-flex flex-wrap gap-1' }, [
      el('button', {
        type: 'button',
        className: 'btn btn-outline-primary btn-sm',
        text: 'View',
        onClick: () => openDetailModal(c.id),
      }),
    ]);

    if (currentUser?.role === 'treasurer' && c.payment_status !== 'paid') {
      actionBtns.appendChild(
        el('button', {
          type: 'button',
          className: 'btn btn-success btn-sm',
          text: 'Verify Pay',
          onClick: () => openPaymentModal(c),
        })
      );
    }

    if (c.payment_status !== 'paid' && !c.extended_due_at) {
      actionBtns.appendChild(
        el('button', {
          type: 'button',
          className: 'btn btn-outline-warning btn-sm',
          text: '+7d Grace',
          onClick: () => handleExtendDeadline(c.id),
        })
      );
    }

    if (currentUser?.role === 'police_admin') {
      actionBtns.appendChild(
        el('button', {
          type: 'button',
          className: 'btn btn-outline-secondary btn-sm',
          text: 'Edit',
          onClick: () => openEditModal(c.id),
        })
      );
    }

    const paymentCellChildren = [renderStatusBadge(c.payment_status)];
    if (isPastDue(c)) {
      paymentCellChildren.push(el('span', { className: 'badge bg-danger ms-1', text: 'OVERDUE' }));
    }

    const tr = el('tr', {}, [
      el('td', { 'data-label': 'Ticket #', className: 'fw-semibold text-nowrap', text: c.ticket_number }),
      el('td', { 'data-label': 'Violator', text: c.violator_name }),
      el('td', { 'data-label': 'License / Plate' }, [
        el('div', { text: c.license_number }),
        el('div', { className: 'small text-muted', text: c.plate_number }),
      ]),
      el('td', { 'data-label': 'Barangay & Time' }, [
        el('div', { text: c.barangay }),
        el('div', { className: 'small text-muted', text: c.apprehended_at_pst }),
      ]),
      el('td', { 'data-label': 'Violations', className: 'small', text: c.violations_summary || '-' }),
      el('td', { 'data-label': 'Fine', className: 'fw-semibold', text: `₱${Number(c.total_fine).toFixed(2)}` }),
      el('td', { 'data-label': 'Payment' }, paymentCellChildren),
      el('td', { 'data-label': 'Integrity' }, renderStatusBadge(c.review_status)),
      el('td', { 'data-label': 'Actions' }, actionBtns),
    ]);

    tbody.appendChild(tr);
  }
}

async function openDetailModal(citationId) {
  const data = await apiRequest(`/citations/${citationId}`);
  const c = data.citation;
  const body = document.getElementById('detailBody');
  body.replaceChildren();

  document.getElementById('detailDialogTitle').textContent = `Citation ${c.ticket_number}`;

  const infoList = el('div', { className: 'row g-2' }, [
    el('div', { className: 'col-6', text: `Violator: ${c.violator_name}` }),
    el('div', { className: 'col-6', text: `License: ${c.license_number}` }),
    el('div', { className: 'col-6', text: `Plate: ${c.plate_number} (${c.vehicle_type})` }),
    el('div', { className: 'col-6', text: `Barangay: ${c.barangay}` }),
    el('div', { className: 'col-12', text: `Place Details: ${c.place_details || 'Not specified'}` }),
    el('div', { className: 'col-12', text: `Address: ${c.address}` }),
    el('div', { className: 'col-6', text: `Apprehended (PST): ${c.apprehended_at_pst}` }),
    el('div', { className: 'col-6', text: `Enforcer: ${c.enforcer_name}` }),
    el('div', {
      className: 'col-6',
      text: c.latitude != null && c.longitude != null
        ? `GPS: ${Number(c.latitude).toFixed(5)}, ${Number(c.longitude).toFixed(5)}`
        : 'GPS: Not captured (uses Barangay centroid on map)',
    }),
    el('div', { className: 'col-6', text: `Clock Drift: ${c.clock_drift_seconds}s` }),
    el('div', { className: 'col-6', text: `Signature Valid: ${c.signature_valid ? 'YES' : 'NO'}` }),
  ]);
  body.appendChild(infoList);

  body.appendChild(
    el('div', { className: 'd-flex justify-content-start' }, [
      el('button', {
        type: 'button',
        className: 'btn btn-outline-primary btn-sm',
        text: 'Locate Where & When on Map',
        onClick: () => {
          closeDialog('detailDialog');
          locateCitationOnMap(c);
        },
      }),
    ])
  );

  if (c.flag_reason) {
    body.appendChild(el('div', { className: 'alert alert-danger py-2 mb-0', text: `Flag Reason: ${c.flag_reason}` }));
  }

  const itemsList = el('ul', { className: 'list-group list-group-flush' });
  for (const item of data.items) {
    itemsList.appendChild(
      el('li', { className: 'list-group-item d-flex justify-content-between px-0 py-1' }, [
        el('span', { text: item.violation_name_snapshot }),
        el('strong', { text: `₱${Number(item.fine_at_issuance).toFixed(2)}` }),
      ])
    );
  }
  body.appendChild(el('div', {}, [el('div', { className: 'fw-bold mb-1', text: 'Violations' }), itemsList]));

  if (c.violator_signature_base64 && c.violator_signature_base64.startsWith('data:image/')) {
    body.appendChild(
      el('div', {}, [
        el('div', { className: 'fw-bold mb-1', text: 'Violator Digital Signature' }),
        el('img', {
          src: c.violator_signature_base64,
          alt: 'Violator signature',
          className: 'border rounded bg-white p-1',
          style: 'max-height: 90px;',
        }),
      ])
    );
  }

  const auditWrapper = el('div', {}, [el('div', { className: 'fw-bold mb-1', text: 'Audit Log History' })]);
  if (data.auditLogs.length === 0) {
    auditWrapper.appendChild(el('div', { className: 'text-muted', text: 'No administrator changes recorded.' }));
  } else {
    const ul = el('ul', { className: 'list-group list-group-flush' });
    for (const log of data.auditLogs) {
      ul.appendChild(
        el('li', {
          className: 'list-group-item px-0 py-1',
          text: `[${log.created_at}] ${log.admin_name} (${log.action_type}): ${log.field_name} "${log.old_value ?? ''}" -> "${log.new_value ?? ''}" (${log.reason || ''})`,
        })
      );
    }
    auditWrapper.appendChild(ul);
  }
  body.appendChild(auditWrapper);

  openDialog('detailDialog');
}

function openPaymentModal(citation) {
  document.getElementById('payCitationId').value = citation.id;
  document.getElementById('paymentCitationSummary').textContent =
    `${citation.ticket_number} — ${citation.violator_name} (Total Fine: ₱${Number(citation.total_fine).toFixed(2)})`;
  document.getElementById('payReceiptNo').value = '';
  document.getElementById('payAmount').value = Number(citation.total_fine).toFixed(2);
  openDialog('paymentDialog');
}

async function openEditModal(citationId) {
  const data = await apiRequest(`/citations/${citationId}`);
  const c = data.citation;
  document.getElementById('editCitationId').value = c.id;
  document.getElementById('editViolatorName').value = c.violator_name;
  document.getElementById('editLicense').value = c.license_number;
  document.getElementById('editPlate').value = c.plate_number;
  document.getElementById('editBarangay').value = c.barangay;
  document.getElementById('editReason').value = '';
  openDialog('editDialog');
}

async function handleExtendDeadline(citationId) {
  await apiRequest(`/citations/${citationId}/extend-deadline`, {
    method: 'POST',
    body: JSON.stringify({ reason: 'Extended up to 1 week per Treasurer/Police approval' }),
  });
  showAlert('Payment deadline extended up to 7 days.');
  await Promise.all([loadCitations(), loadKpis()]);
}

async function loadFlaggedQueue() {
  const data = await apiRequest('/citations?reviewStatus=flagged');
  const tbody = document.getElementById('flaggedTbody');
  tbody.replaceChildren();

  if (data.citations.length === 0) {
    tbody.appendChild(
      el('tr', {}, el('td', { colspan: '7', className: 'text-center text-muted py-4', text: 'No flagged citations pending review.' }))
    );
    return;
  }

  for (const c of data.citations) {
    const actions = el('div', { className: 'd-flex gap-1' }, [
      el('button', {
        type: 'button',
        className: 'btn btn-outline-primary btn-sm',
        text: 'Inspect',
        onClick: () => openDetailModal(c.id),
      }),
    ]);
    if (currentUser?.role === 'police_admin') {
      actions.appendChild(
        el('button', {
          type: 'button',
          className: 'btn btn-success btn-sm',
          text: 'Resolve',
          onClick: async () => {
            const note = window.prompt('Enter verification/resolution note for audit log:');
            if (!note || note.trim().length < 3) return;
            await apiRequest(`/citations/${c.id}/resolve-review`, {
              method: 'POST',
              body: JSON.stringify({ reason: note.trim() }),
            });
            showAlert(`Citation ${c.ticket_number} marked resolved.`);
            await Promise.all([loadFlaggedQueue(), loadKpis(), loadCitations()]);
          },
        })
      );
    }

    tbody.appendChild(
      el('tr', {}, [
        el('td', { 'data-label': 'Ticket #', text: c.ticket_number }),
        el('td', { 'data-label': 'Violator', text: c.violator_name }),
        el('td', { 'data-label': 'Enforcer', text: c.enforcer_name }),
        el('td', { 'data-label': 'Device Time', text: c.apprehended_at_pst }),
        el('td', { 'data-label': 'Drift (s)', text: String(c.clock_drift_seconds) }),
        el('td', { 'data-label': 'Flag Reason', className: 'text-danger small', text: c.flag_reason || 'Flagged' }),
        el('td', { 'data-label': 'Actions' }, actions),
      ])
    );
  }
}

// Space-Time Cube state
let spaceTimeBins = [];   // Array of { time, geojson }
let spaceTimeCurrentIndex = 0;
let spaceTimeAnimationInterval = null;

function ensureHotspotMap() {
  if (!window.L) return null;
  if (!hotspotMap) {
    hotspotMap = window.L.map('hotspotMap').setView([16.121, 120.403], 13);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(hotspotMap);
    hotspotMarkersLayer = window.L.layerGroup().addTo(hotspotMap);
  }
  return hotspotMap;
}

function getHotspotColor(clusterType) {
  const normalized = String(clusterType || '');
  if (normalized.includes('Hotspot')) return '#dc3545';
  if (normalized.includes('Coldspot')) return '#0d6efd';
  return '#ffc107';
}

function buildPopupNode(props) {
  const wrapper = el('div', { className: 'small' });
  wrapper.appendChild(el('strong', { text: props.barangay || 'San Fabian' }));

  const lines = [];
  if (props.ticket_number) lines.push(`Ticket: ${props.ticket_number}`);
  if (props.time_bin) lines.push(`When: ${props.time_bin}`);
  if (props.apprehended_at_pst) lines.push(`Timestamp: ${props.apprehended_at_pst}`);
  if (props.place_details) lines.push(`Place: ${props.place_details}`);
  if (props.overall_trend) lines.push(`Trajectory: ${props.overall_trend}`);
  if (props.cluster_type || props.trend) lines.push(`Cluster: ${props.cluster_type || props.trend}`);
  if (props.count !== undefined || props.total_count !== undefined) {
    lines.push(`Apprehensions: ${props.count ?? props.total_count}`);
  }
  if (typeof props.z_score === 'number') lines.push(`Z-Score: ${props.z_score.toFixed(2)}`);
  else if (typeof props.latest_z_score === 'number') lines.push(`Latest Z-Score: ${props.latest_z_score.toFixed(2)}`);
  if (typeof props.p_value === 'number') lines.push(`P-Value: ${props.p_value.toFixed(4)}`);
  if (props.approximate_records > 0 || props.approximate_location) {
    lines.push('Location: Barangay centroid fallback');
  }

  for (const line of lines) {
    wrapper.appendChild(el('div', { text: line }));
  }
  return wrapper;
}

function renderTracedRecordsTable(records, heading, metaText) {
  const titleEl = document.getElementById('hotspotRecordsTitle');
  const metaEl = document.getElementById('hotspotRecordsMeta');
  const tbody = document.getElementById('hotspotRecordsTbody');
  if (!tbody) return;

  if (titleEl) titleEl.textContent = heading || 'Traced Apprehension Records';
  if (metaEl) metaEl.textContent = metaText || `${records.length} record(s)`;

  tbody.replaceChildren();
  if (!records || records.length === 0) {
    tbody.appendChild(
      el('tr', {}, el('td', { colspan: '7', className: 'text-center text-muted py-3', text: 'No apprehension records for this selection.' }))
    );
    return;
  }

  for (const r of records) {
    const placeText = r.place_details ? `${r.barangay} — ${r.place_details}` : r.barangay || 'Unknown';
    const locBadge = r.approximate_location
      ? el('span', { className: 'badge bg-secondary-subtle text-secondary-emphasis', text: 'Barangay Centroid' })
      : el('span', { className: 'badge bg-success-subtle text-success-emphasis', text: 'Exact GPS' });

    tbody.appendChild(
      el('tr', {}, [
        el('td', { className: 'fw-semibold text-nowrap', text: r.ticket_number || `#${r.id}` }),
        el('td', { className: 'small text-nowrap', text: r.apprehended_at_pst || r.time_bin || '-' }),
        el('td', { className: 'small', text: placeText }),
        el('td', { className: 'small', text: r.violator_name || '-' }),
        el('td', { className: 'small', text: r.violations || '-' }),
        el('td', {}, locBadge),
        el('td', {}, [
          el('button', {
            type: 'button',
            className: 'btn btn-outline-primary btn-sm',
            text: 'View',
            onClick: () => openDetailModal(r.id),
          }),
        ]),
      ])
    );
  }
}

function renderTimelineChart(timeline) {
  const canvas = document.getElementById('timelineChart');
  if (!canvas || !window.Chart) return;
  if (timelineChartInstance) {
    timelineChartInstance.destroy();
    timelineChartInstance = null;
  }

  const rows = timeline || [];
  const labels = rows.map((r) => r.time_bin);
  const counts = rows.map((r) => Number(r.total_count || 0));
  const colors = rows.map((r) => (r.hotspots > 0 ? '#dc3545' : '#1d4ed8'));

  timelineChartInstance = new window.Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Apprehensions (Click bar to jump)',
          data: counts,
          backgroundColor: colors,
        },
      ],
    },
    options: {
      responsive: true,
      onClick: (_evt, elements) => {
        if (!elements || elements.length === 0) return;
        const idx = elements[0].index;
        const binLabel = labels[idx];
        const targetIdx = spaceTimeBins.findIndex((b) => b.time === binLabel);
        if (targetIdx >= 0) {
          stopSpaceTimeAnimation();
          renderSpaceTimeBin(targetIdx);
        }
      },
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
    },
  });
}

function renderSpatialHotspotMap(geojsonOrPoints, options = {}) {
  const map = ensureHotspotMap();
  if (!map || !hotspotMarkersLayer) return;

  hotspotMarkersLayer.clearLayers();
  const bounds = [];

  const features = geojsonOrPoints?.type === 'FeatureCollection' && geojsonOrPoints.features
    ? geojsonOrPoints.features
    : (Array.isArray(geojsonOrPoints) ? geojsonOrPoints : []);

  for (const f of features) {
    const geom = f.geometry;
    const props = f.properties || f;

    if (geom && geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
      const clusterType = props.overall_trend && options.useOverallTrend
        ? props.overall_trend
        : (props.cluster_type || props.trend || 'Not Significant');
      const color = getHotspotColor(clusterType);

      const polyLayer = window.L.geoJSON(f, {
        style: {
          color: '#1e293b',
          weight: 1.5,
          fillColor: color,
          fillOpacity: 0.55,
        },
      });

      polyLayer.bindPopup(() => buildPopupNode(props));
      polyLayer.on('click', () => {
        if (Array.isArray(props.tickets) && props.tickets.length > 0) {
          renderTracedRecordsTable(
            props.tickets,
            `Records in ${props.barangay || props.spatial_id}`,
            props.time_bin ? `Time Bin: ${props.time_bin} (${props.tickets.length} shown)` : `${props.tickets.length} record(s)`
          );
        } else if (Array.isArray(props.citation_ids) && lastHotspotPayload?.points) {
          const idSet = new Set(props.citation_ids);
          const matched = lastHotspotPayload.points.filter((pt) => idSet.has(pt.id));
          renderTracedRecordsTable(
            matched,
            `Records in ${props.barangay || props.spatial_id}`,
            `${matched.length} record(s) across ${props.overall_trend || 'period'}`
          );
        }
      });

      polyLayer.addTo(hotspotMarkersLayer);
      const layerBounds = polyLayer.getBounds();
      if (layerBounds.isValid()) {
        bounds.push(layerBounds.getSouthWest(), layerBounds.getNorthEast());
      }
      continue;
    }

    let lat;
    let lng;
    if (geom && geom.type === 'Point' && Array.isArray(geom.coordinates)) {
      lng = Number(geom.coordinates[0]);
      lat = Number(geom.coordinates[1]);
    } else {
      lat = Number(props.latitude ?? props.avg_lat ?? props.center_lat);
      lng = Number(props.longitude ?? props.avg_lng ?? props.center_lng);
    }

    if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
    bounds.push([lat, lng]);

    const clusterType = props.cluster_type || props.trend || (props.approximate_location ? 'Approximate' : 'Hotspot');
    const color = options.isPins
      ? (props.approximate_location ? '#64748b' : '#dc3545')
      : getHotspotColor(clusterType);
    const radius = options.isPins
      ? 7
      : Math.min(28, 8 + Math.max(Number(props.citation_count || props.count || 1), 0) * 2.5);

    const circle = window.L.circleMarker([lat, lng], {
      radius,
      color: '#1e293b',
      weight: 1.5,
      fillColor: color,
      fillOpacity: 0.78,
    });

    circle.bindPopup(() => buildPopupNode(props));
    circle.on('click', () => {
      if (options.isPins && props.id) {
        renderTracedRecordsTable([props], `Selected Citation ${props.ticket_number}`, props.apprehended_at_pst || '');
      } else if (Array.isArray(props.tickets)) {
        renderTracedRecordsTable(props.tickets, `Records in ${props.barangay || 'Zone'}`, `${props.tickets.length} record(s)`);
      }
    });
    circle.addTo(hotspotMarkersLayer);
  }

  if (bounds.length > 0 && !options.preserveView) {
    map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
  }
  setTimeout(() => map.invalidateSize(), 150);
}

function renderTrendSummaryCards(summary, emergingGeojson) {
  const trendSummaryCards = document.getElementById('trendSummaryCards');
  if (!trendSummaryCards) return;
  trendSummaryCards.replaceChildren();

  const s = summary || {};
  const emergingFeatures = emergingGeojson?.features || [];
  const emergingCounts = {};
  for (const f of emergingFeatures) {
    const t = f.properties?.overall_trend || 'No Pattern Detected';
    if (t !== 'No Pattern Detected') {
      emergingCounts[t] = (emergingCounts[t] || 0) + 1;
    }
  }

  const cards = [
    { label: 'Significant Hotspots', value: s.hotspots || 0, badge: 'bg-danger-subtle text-danger-emphasis' },
    { label: 'Significant Coldspots', value: s.coldspots || 0, badge: 'bg-primary-subtle text-primary-emphasis' },
    { label: 'Not Significant', value: s.not_significant || 0, badge: 'bg-warning-subtle text-dark' },
    { label: 'Time Bins / Spatial Units', value: `${s.time_bins || 0} / ${s.spatial_units || 0}`, badge: 'bg-info-subtle text-info-emphasis' },
  ];

  if (s.total_records !== undefined) {
    cards.push({
      label: 'Total Records Mapped',
      value: s.approximate_records > 0 ? `${s.total_records} (${s.approximate_records} centroid fallback)` : String(s.total_records),
      badge: 'bg-success-subtle text-success-emphasis',
    });
  }

  for (const [trendName, cnt] of Object.entries(emergingCounts)) {
    cards.push({
      label: trendName,
      value: cnt,
      badge: trendName.includes('Hotspot') ? 'bg-danger-subtle text-danger-emphasis' : 'bg-primary-subtle text-primary-emphasis',
    });
  }

  for (const c of cards) {
    trendSummaryCards.appendChild(
      el('div', { className: 'col-12 col-sm-6 col-md-4 col-lg-3' }, [
        el('div', { className: 'card card-hotspot-trend h-100' }, [
          el('div', { className: 'card-body d-flex flex-column justify-content-center' }, [
            el('div', { className: `badge ${c.badge} mb-1 align-self-start`, text: c.label }),
            el('div', { className: 'fw-bold fs-5', text: String(c.value) }),
          ]),
        ]),
      ])
    );
  }
}

async function loadHotspots() {
  const fromDate = document.getElementById('hsFromDate').value;
  const toDate = document.getElementById('hsToDate').value;
  const violationId = document.getElementById('hsViolation').value;
  const barangay = document.getElementById('hsBarangay').value.trim();
  const timeStep = document.getElementById('hsTimeStep').value;
  const spatialBin = document.getElementById('hsSpatialBin').value;
  const mode = document.getElementById('hsAnalysisMode').value;

  const mapTitle = document.getElementById('mapTitle');
  const spaceTimeControls = document.getElementById('spaceTimeControls');
  const spaceTimeTrendCard = document.getElementById('spaceTimeTrendCard');

  stopSpaceTimeAnimation();
  spaceTimeTrendCard.classList.remove('d-none');

  try {
    const endpoint = mode === 'spatial' ? '/hotspots/spatial' : '/hotspots/space-time';
    const data = await apiRequest(endpoint, {
      method: 'POST',
      body: JSON.stringify({
        fromDate: fromDate || null,
        toDate: toDate || null,
        violationId: violationId ? parseInt(violationId, 10) : null,
        barangay: barangay || null,
        timeStep,
        spatialBin,
        h3Resolution: 8,
        spatialNeighbors: 8,
        temporalLags: 1,
        permutations: 999,
        alpha: 0.05,
      }),
    });

    lastHotspotPayload = data;
    renderTrendSummaryCards(data.summary, data.emerging_trends);
    renderTimelineChart(data.timeline || []);

    spaceTimeBins = [];
    if (mode === 'space-time') {
      const featuresByTime = {};
      for (const f of (data.geojson?.features || [])) {
        const t = f.properties.time_bin;
        if (!featuresByTime[t]) featuresByTime[t] = [];
        featuresByTime[t].push(f);
      }
      const orderedTimes = (data.timeline || [])
        .map((r) => r.time_bin)
        .filter((t) => featuresByTime[t]?.length);

      const timesToUse = orderedTimes.length > 0 ? orderedTimes : Object.keys(featuresByTime).sort();
      for (const t of timesToUse) {
        spaceTimeBins.push({
          time: t,
          geojson: { type: 'FeatureCollection', features: featuresByTime[t] },
        });
      }
    }

    if (mode === 'space-time') {
      mapTitle.textContent = 'Space-Time Hotspot Map (San Fabian)';
      spaceTimeControls.classList.remove('d-none');
      renderSpaceTimeControls(spaceTimeBins);
      if (spaceTimeBins.length > 0) {
        renderSpaceTimeBin(0);
      } else {
        renderSpatialHotspotMap({ type: 'FeatureCollection', features: [] });
        renderTracedRecordsTable([], 'Traced Apprehension Records', 'No records found');
      }
    } else if (mode === 'emerging') {
      mapTitle.textContent = 'Emerging Space-Time Trends (San Fabian)';
      spaceTimeControls.classList.add('d-none');
      renderSpatialHotspotMap(data.emerging_trends || { type: 'FeatureCollection', features: [] }, { useOverallTrend: true });
      renderTracedRecordsTable(
        data.points || [],
        'All Matching Apprehension Records',
        `${(data.points || []).length} record(s) — click a hexagon to filter`
      );
    } else if (mode === 'spatial') {
      mapTitle.textContent = 'Spatial Getis-Ord Gi* Hotspots (San Fabian)';
      spaceTimeControls.classList.add('d-none');
      renderSpatialHotspotMap(data.geojson || { type: 'FeatureCollection', features: [] });
      renderTracedRecordsTable(
        data.points || [],
        'All Matching Apprehension Records',
        `${(data.points || []).length} record(s) — click a hexagon to filter`
      );
    } else {
      mapTitle.textContent = 'Individual Apprehension Pins (Where & When)';
      spaceTimeControls.classList.add('d-none');
      renderSpatialHotspotMap(data.points || [], { isPins: true });
      renderTracedRecordsTable(
        data.points || [],
        'Individual Apprehension Records',
        `${(data.points || []).length} record(s) plotted`
      );
    }

    if (pendingLocateCitation) {
      focusLocatedCitation(pendingLocateCitation);
      pendingLocateCitation = null;
    }

    try {
      const legacyParams = new URLSearchParams();
      if (fromDate) legacyParams.set('fromDate', fromDate);
      if (toDate) legacyParams.set('toDate', toDate);
      if (violationId) legacyParams.set('violationId', violationId);
      if (barangay) legacyParams.set('barangay', barangay);
      const legacyData = await apiRequest(`/hotspots?${legacyParams.toString()}`);
      renderBarangayTable(legacyData.byBarangay || []);
      renderHourChart(legacyData.byHourPst || []);
    } catch (_e) {
      // Non-fatal if legacy endpoint fails
    }
  } catch (err) {
    showAlert(err.message || 'Space-time analysis failed.', 'danger');
  }
}

function focusLocatedCitation(citation) {
  const map = ensureHotspotMap();
  if (!map || !lastHotspotPayload?.points) return;

  const matched = lastHotspotPayload.points.find((p) => Number(p.id) === Number(citation.id));
  if (matched) {
    map.setView([matched.latitude, matched.longitude], 16);
    renderTracedRecordsTable(
      [matched],
      `Located Record: ${matched.ticket_number}`,
      `${matched.apprehended_at_pst} — ${matched.barangay}`
    );
  }
}

function locateCitationOnMap(citation) {
  pendingLocateCitation = citation;
  document.getElementById('hsAnalysisMode').value = 'pins';
  document.getElementById('hsTimeStep').disabled = true;
  switchTab('hotspots');
}

function renderBarangayTable(byBarangay) {
  const tbody = document.getElementById('hotspotBarangayTbody');
  tbody.replaceChildren();
  if (!byBarangay || byBarangay.length === 0) {
    tbody.appendChild(el('tr', {}, el('td', { colspan: '3', className: 'text-center text-muted py-3', text: 'No apprehension data yet.' })));
    return;
  }
  for (const row of byBarangay) {
    tbody.appendChild(
      el('tr', {}, [
        el('td', { text: row.barangay || row.dominant_barangay || 'Unknown' }),
        el('td', { className: 'fw-bold', text: String(row.citation_count || row.apprehension_count || 0) }),
        el('td', { text: `₱${Number(row.total_fines || 0).toFixed(2)}` }),
      ])
    );
  }
}

function renderHourChart(byHourPst) {
  const hours = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`);
  const countsByHour = new Array(24).fill(0);
  for (const h of (byHourPst || [])) {
    if (h.hour_pst >= 0 && h.hour_pst < 24) {
      countsByHour[h.hour_pst] = Number(h.citation_count);
    }
  }

  const ctx = document.getElementById('hourChart').getContext('2d');
  if (hourChartInstance) {
    hourChartInstance.destroy();
  }
  if (window.Chart) {
    hourChartInstance = new window.Chart(ctx, {
      type: 'bar',
      data: {
        labels: hours,
        datasets: [
          {
            label: 'Apprehensions (PST)',
            data: countsByHour,
            backgroundColor: '#14365d',
          },
        ],
      },
      options: {
        responsive: true,
        scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
      },
    });
  }
}

function renderSpaceTimeControls(bins) {
  const slider = document.getElementById('timeSlider');
  const label = document.getElementById('timeLabel');
  const prevBtn = document.getElementById('timePrev');
  const nextBtn = document.getElementById('timeNext');
  const playBtn = document.getElementById('timePlayPause');

  slider.max = Math.max(0, bins.length - 1);
  slider.value = 0;
  spaceTimeCurrentIndex = 0;

  if (bins.length > 0) {
    label.textContent = bins[0].time;
    prevBtn.disabled = true;
    nextBtn.disabled = bins.length <= 1;
    playBtn.disabled = bins.length <= 1;
  } else {
    label.textContent = 'No data';
    prevBtn.disabled = true;
    nextBtn.disabled = true;
    playBtn.disabled = true;
  }

  slider.oninput = (e) => renderSpaceTimeBin(parseInt(e.target.value, 10));
  prevBtn.onclick = () => {
    if (spaceTimeCurrentIndex > 0) renderSpaceTimeBin(spaceTimeCurrentIndex - 1);
  };
  nextBtn.onclick = () => {
    if (spaceTimeCurrentIndex < bins.length - 1) renderSpaceTimeBin(spaceTimeCurrentIndex + 1);
  };
  playBtn.onclick = toggleSpaceTimeAnimation;
}

function renderSpaceTimeBin(index) {
  if (index < 0 || index >= spaceTimeBins.length) return;
  spaceTimeCurrentIndex = index;

  const slider = document.getElementById('timeSlider');
  const label = document.getElementById('timeLabel');
  const prevBtn = document.getElementById('timePrev');
  const nextBtn = document.getElementById('timeNext');

  slider.value = index;
  label.textContent = spaceTimeBins[index].time;
  prevBtn.disabled = index === 0;
  nextBtn.disabled = index === spaceTimeBins.length - 1;

  renderSpatialHotspotMap(spaceTimeBins[index].geojson);

  const binTickets = [];
  for (const f of (spaceTimeBins[index].geojson.features || [])) {
    if (Array.isArray(f.properties?.tickets)) {
      binTickets.push(...f.properties.tickets);
    }
  }
  renderTracedRecordsTable(
    binTickets,
    `Records in ${spaceTimeBins[index].time}`,
    `${binTickets.length} record(s) — click a hexagon to narrow down`
  );
}

function stopSpaceTimeAnimation() {
  if (spaceTimeAnimationInterval) {
    clearInterval(spaceTimeAnimationInterval);
    spaceTimeAnimationInterval = null;
  }
  const playBtn = document.getElementById('timePlayPause');
  if (playBtn) {
    playBtn.textContent = '▶ Play';
    playBtn.classList.remove('playing');
  }
}

function toggleSpaceTimeAnimation() {
  if (spaceTimeBins.length <= 1) return;
  if (spaceTimeAnimationInterval) {
    stopSpaceTimeAnimation();
  } else {
    const speed = parseInt(document.getElementById('timeSpeed').value, 10) || 1000;
    const playBtn = document.getElementById('timePlayPause');
    spaceTimeAnimationInterval = setInterval(() => {
      const next = (spaceTimeCurrentIndex + 1) % spaceTimeBins.length;
      renderSpaceTimeBin(next);
    }, speed);
    playBtn.textContent = '⏸ Pause';
    playBtn.classList.add('playing');
  }
}

function bindSpaceTimeControls() {
  const modeEl = document.getElementById('hsAnalysisMode');
  const stepEl = document.getElementById('hsTimeStep');
  const binEl = document.getElementById('hsSpatialBin');
  if (modeEl && stepEl && binEl) {
    const syncControlStates = () => {
      const mode = modeEl.value;
      stepEl.disabled = mode === 'spatial' || mode === 'pins';
      binEl.disabled = mode === 'pins';
    };
    modeEl.addEventListener('change', () => {
      syncControlStates();
      loadHotspots().catch((err) => showAlert(err.message, 'danger'));
    });
    syncControlStates();
  }
}

async function loadLtoUnpaid() {
  const data = await apiRequest('/reports/lto-unpaid');
  const tbody = document.getElementById('ltoTbody');
  tbody.replaceChildren();
  if (data.unpaidViolators.length === 0) {
    tbody.appendChild(
      el('tr', {}, el('td', { colspan: '6', className: 'text-center text-muted py-3', text: 'No overdue unpaid violators.' }))
    );
    return;
  }
  for (const r of data.unpaidViolators) {
    tbody.appendChild(
      el('tr', {}, [
        el('td', { text: r.ticket_number }),
        el('td', { text: r.violator_name }),
        el('td', { text: r.license_number }),
        el('td', { text: r.plate_number }),
        el('td', { text: String(r.effective_due_at) }),
        el('td', { text: `₱${Number(r.total_fine).toFixed(2)}` }),
      ])
    );
  }
}

async function loadAdminData() {
  if (currentUser?.role !== 'police_admin') return;
  const [usersData, violData] = await Promise.all([
    apiRequest('/admin/users'),
    apiRequest('/references/violations'),
  ]);

  const usersTbody = document.getElementById('adminUsersTbody');
  usersTbody.replaceChildren();
  for (const u of usersData.users) {
    usersTbody.appendChild(
      el('tr', {}, [
        el('td', { text: u.username }),
        el('td', { text: u.full_name }),
        el('td', { text: u.role }),
        el('td', { text: u.has_device_key ? 'Registered' : 'None' }),
        el('td', { text: u.is_active ? 'Active' : 'Inactive' }),
      ])
    );
  }

  const violTbody = document.getElementById('adminViolationsTbody');
  violTbody.replaceChildren();
  for (const v of violData.violations) {
    violTbody.appendChild(
      el('tr', {}, [
        el('td', { text: v.code }),
        el('td', { text: v.violation_name }),
        el('td', { text: `₱${Number(v.fine_amount).toFixed(2)}` }),
      ])
    );
  }
}

async function populateViolationFilter() {
  const data = await apiRequest('/references/violations');
  const select = document.getElementById('hsViolation');
  select.replaceChildren(el('option', { value: '', text: 'All Violations' }));
  for (const v of data.violations) {
    select.appendChild(el('option', { value: String(v.id), text: `${v.violation_name} (₱${Number(v.fine_amount).toFixed(0)})` }));
  }
}

function switchTab(tabName) {
  document.querySelectorAll('#portalTabs .nav-link').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('d-none', panel.id !== `tab-${tabName}`);
  });

  if (tabName === 'flagged') loadFlaggedQueue().catch((e) => showAlert(e.message, 'danger'));
  if (tabName === 'hotspots') loadHotspots().catch((e) => showAlert(e.message, 'danger'));
  if (tabName === 'reports') loadLtoUnpaid().catch((e) => showAlert(e.message, 'danger'));
  if (tabName === 'admin') loadAdminData().catch((e) => showAlert(e.message, 'danger'));
}

async function enterPortal(user) {
  currentUser = user;
  document.body.classList.add('is-authenticated');
  document.getElementById('loginView').classList.add('d-none');
  document.getElementById('portalView').classList.remove('d-none');
  document.getElementById('navUserBox').classList.remove('d-none');
  document.getElementById('navUserBox').classList.add('d-flex');
  document.getElementById('navUserLabel').textContent = user.fullName;
  document.getElementById('navRoleBadge').textContent = user.role;

  document.getElementById('adminTabNav').classList.toggle('d-none', user.role !== 'police_admin');

  await Promise.all([loadKpis(), loadCitations(), populateViolationFilter()]);
}

function bindEvents() {
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertBox = document.getElementById('loginAlert');
    alertBox.classList.add('d-none');
    try {
      const username = document.getElementById('loginUsername').value.trim();
      const password = document.getElementById('loginPassword').value;
      const data = await apiRequest('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      if (data.user.role === 'enforcer') {
        throw new Error('Traffic enforcer accounts use the Android mobile app.');
      }
      setSession(data.token, data.user);
      await enterPortal(data.user);
    } catch (err) {
      alertBox.textContent = err.message;
      alertBox.classList.remove('d-none');
    }
  });

  document.getElementById('logoutBtn').addEventListener('click', () => {
    clearSession();
    window.location.reload();
  });

  document.querySelectorAll('#portalTabs .nav-link').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
  });

  document.getElementById('filterForm').addEventListener('submit', (e) => {
    e.preventDefault();
    loadCitations().catch((err) => showAlert(err.message, 'danger'));
  });

  document.getElementById('hotspotFilterForm').addEventListener('submit', (e) => {
    e.preventDefault();
    loadHotspots().catch((err) => showAlert(err.message, 'danger'));
  });

  document.getElementById('refreshFlaggedBtn').addEventListener('click', () => {
    loadFlaggedQueue().catch((err) => showAlert(err.message, 'danger'));
  });

  const refreshAllBtn = document.getElementById('refreshAllBtn');
  if (refreshAllBtn) {
    refreshAllBtn.addEventListener('click', () => {
      Promise.all([loadKpis(), loadCitations()])
        .then(() => {
          const activeBtn = document.querySelector('#portalTabs .nav-link.active');
          const tab = activeBtn?.getAttribute('data-tab');
          if (tab && tab !== 'citations') switchTab(tab);
        })
        .catch((err) => showAlert(err.message, 'danger'));
    });
  }

  document.getElementById('refreshLtoBtn').addEventListener('click', () => {
    loadLtoUnpaid().catch((err) => showAlert(err.message, 'danger'));
  });

  document.getElementById('paymentForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const id = document.getElementById('payCitationId').value;
      const officialReceiptNo = document.getElementById('payReceiptNo').value.trim();
      const paidAmount = Number(document.getElementById('payAmount').value);
      await apiRequest(`/citations/${id}/verify-payment`, {
        method: 'POST',
        body: JSON.stringify({ officialReceiptNo, paidAmount }),
      });
      closeDialog('paymentDialog');
      showAlert('Payment verified successfully.');
      await Promise.all([loadCitations(), loadKpis()]);
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  document.getElementById('editForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const id = document.getElementById('editCitationId').value;
      await apiRequest(`/citations/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          violatorName: document.getElementById('editViolatorName').value,
          licenseNumber: document.getElementById('editLicense').value,
          plateNumber: document.getElementById('editPlate').value,
          barangay: document.getElementById('editBarangay').value,
          reason: document.getElementById('editReason').value,
        }),
      });
      closeDialog('editDialog');
      showAlert('Citation updated and recorded in audit log.');
      await loadCitations();
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  document.getElementById('pdfReportForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const params = new URLSearchParams();
      const status = document.getElementById('pdfStatus').value;
      const barangay = document.getElementById('pdfBarangay').value.trim();
      if (status) params.set('paymentStatus', status);
      if (barangay) params.set('barangay', barangay);

      const blob = await apiRequest(`/reports/pdf?${params.toString()}`);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  document.getElementById('createUserForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiRequest('/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username: document.getElementById('newUsername').value.trim(),
          password: document.getElementById('newUserPassword').value,
          fullName: document.getElementById('newFullName').value.trim(),
          role: document.getElementById('newUserRole').value,
        }),
      });
      e.target.reset();
      showAlert('User account created.');
      await loadAdminData();
    } catch (err) {
      showAlert(err.message, 'danger');
    }
  });

  bindSpaceTimeControls();
}

initDialogs();
bindEvents();

const savedToken = getToken();
const savedUser = getStoredUser();
if (savedToken && savedUser) {
  enterPortal(savedUser).catch(() => {
    clearSession();
  });
}
