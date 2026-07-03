const express  = require("express");
const router   = express.Router();
const PDFDocument = require("pdfkit");
const { protect, adminOnly } = require("../middleware/auth");
const Invoice         = require("../models/Invoice");
const Billing         = require("../models/Billing");
const Payment         = require("../models/Payment");
const InvoiceTemplate = require("../models/InvoiceTemplate");
const Client          = require("../models/Client");
const Project         = require("../models/Project");

router.use(protect, adminOnly);

// ── Helpers ──────────────────────────────────────────────────────
function amountInWords(amount) {
  const ones = ['','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten',
    'Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
  const tens = ['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
  function cvtH(n) {
    if (!n) return '';
    if (n < 20) return ones[n] + ' ';
    if (n < 100) return tens[Math.floor(n/10)] + (n%10 ? ' ' + ones[n%10] : '') + ' ';
    return ones[Math.floor(n/100)] + ' Hundred ' + cvtH(n%100);
  }
  function cvt(n) {
    if (!n) return 'Zero';
    let r = '';
    if (n >= 10000000) { r += cvtH(Math.floor(n/10000000)) + 'Crore '; n %= 10000000; }
    if (n >= 100000)   { r += cvtH(Math.floor(n/100000))   + 'Lakh ';  n %= 100000; }
    if (n >= 1000)     { r += cvtH(Math.floor(n/1000))     + 'Thousand '; n %= 1000; }
    r += cvtH(n);
    return r.trim();
  }
  const rs = Math.floor(amount), ps = Math.round((amount - rs) * 100);
  return 'Indian Rupees ' + cvt(rs) + (ps > 0 ? ' and ' + cvt(ps) + ' Paise' : '') + ' Only';
}

// ── PDF Generator — Indian GST Tax Invoice (matches template) ────
async function generateInvoicePDF(invoice, template, res, download=true) {
  const tmpl    = template || {};
  const client  = invoice.clientId  || {};
  const project = invoice.projectId || {};
  const billing = invoice.billingId || {};

  const taxableAmt = parseFloat(invoice.amount)      || 0;
  const totalTax   = parseFloat(invoice.taxAmount)   || 0;
  const totalAmt   = parseFloat(invoice.totalAmount) || 0;
  const cgstAmt    = parseFloat((totalTax / 2).toFixed(2));
  const sgstAmt    = parseFloat((totalTax / 2).toFixed(2));
  const cgstRate   = taxableAmt > 0 && cgstAmt > 0 ? Math.round((cgstAmt/taxableAmt)*100) : 0;
  const sgstRate   = cgstRate;
  const sacCode    = tmpl.sacCode || '998314';
  const paidAmt    = parseFloat(invoice.paidAmount)  || 0;

  const fmtN  = n => (n||0).toLocaleString('en-IN', {minimumFractionDigits:2, maximumFractionDigits:2});
  const fmtRs = n => '\u20B9 ' + fmtN(n);   // ₹ via unicode
  const fmtDt = d => d ? new Date(d).toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'2-digit'}) : '';

  if (download) {
    res.setHeader('Content-Type','application/pdf');
    res.setHeader('Content-Disposition',`attachment; filename="${invoice.invoiceNumber}.pdf"`);
  } else {
    res.setHeader('Content-Type','application/pdf');
  }

  const doc = new PDFDocument({ size:'A4', margin:0,
    info:{ Title:`Tax Invoice ${invoice.invoiceNumber}` } });

  // Register fonts with Rupee symbol support
  /*const FONT_DIR = '/usr/share/fonts/truetype/freefont/';
  try {
    doc.registerFont('R',  FONT_DIR + 'FreeSans.ttf');
    doc.registerFont('B',  FONT_DIR + 'FreeSansBold.ttf');
  } catch(e) {
    // fallback to Helvetica if fonts not found
    doc.registerFont('R', 'Helvetica');
    doc.registerFont('B', 'Helvetica-Bold');
  }*/

  const path = require('path');

const FONT_DIR = path.join(__dirname, 'fonts');
console.log(FONT_DIR);

doc.registerFont('R', path.join(FONT_DIR, 'FreeSans.ttf'));
doc.registerFont('B', path.join(FONT_DIR, 'FreeSansBold.ttf'));
	
  doc.pipe(res);

  const PW = 595, PH = 842;
  const ML = 28, MR = 28, MT = 28;
  const CW = PW - ML - MR;
  const BD = '#1a1a1a', GR = '#555', LG = '#888', BG = '#f5f5f5', LN = '#aaa';

  // Drawing helpers
  const L  = (x1,y1,x2,y2,c=LN,w=0.5) => doc.moveTo(x1,y1).lineTo(x2,y2).strokeColor(c).lineWidth(w).stroke();
  const HL = (y,x1=ML,x2=PW-MR,c=LN,w=0.5) => L(x1,y,x2,y,c,w);
  const VL = (x,y1,y2,c=LN,w=0.5) => L(x,y1,x,y2,c,w);
  const BOX = (x,y,w,h,fill=null,stroke=LN) => {
    if (fill) doc.rect(x,y,w,h).fill(fill);
    doc.rect(x,y,w,h).strokeColor(stroke).lineWidth(0.5).stroke();
  };

  const T = (text, x, y, opts={}) => {
    const {w, align='left', font='R', size=8, color=BD, wrap=true} = opts;
    doc.font(font).fontSize(size).fillColor(color);
    const to = { align };
    if (w) to.width = w - 6;
    if (!wrap) to.lineBreak = false;
    doc.text(String(text||''), x+3, y, to);
  };

  // Cell: text in a box region
  const CELL = (text, x, y, w, h, opts={}) => {
    const {align='left', font='R', size=8, color=BD, bg=null, padX=4, padY=null} = opts;
    if (bg) doc.rect(x,y,w,h).fill(bg);
    const ty = padY !== null ? y+padY : y + Math.max(2, (h-size*1.2)/2);
    doc.font(font).fontSize(size).fillColor(color);
    doc.text(String(text||''), x+padX, ty, {width:w-padX*2, align, lineBreak:false, ellipsis:true});
  };

  let y = MT;

  // ═══ OUTER BORDER ═══
  doc.rect(ML, MT, CW, PH-MT*2).strokeColor(LN).lineWidth(0.75).stroke();

  // ═══ TITLE ROW ═══
  const TH = 20;
  doc.rect(ML, y, CW, TH).fill(BG);
  doc.font('B').fontSize(14).fillColor(BD).text('Tax Invoice', ML, y+3, {width:CW, align:'center'});
  HL(y+TH, ML, PW-MR, LN, 0.75);
  y += TH;

  // ═══ HEADER: Company (left 55%) + Invoice Details (right 45%) ═══
  const LW = Math.floor(CW * 0.55);
  const RW = CW - LW;
  const RX = ML + LW;
  const HDR_H = 128;

  VL(RX, y, y+HDR_H, LN, 0.5);

  // ── Company info (left) ──
  let cy = y + 6;
  doc.font('B').fontSize(11).fillColor(BD).text(tmpl.companyName||'Your Company', ML+5, cy, {width:LW-10});
  cy += 16;
  const coLines = (tmpl.companyAddress||'').split('\n').filter(Boolean);
  coLines.forEach(line => {
    doc.font('R').fontSize(8).fillColor(GR).text(line, ML+5, cy, {width:LW-10, lineBreak:false}); cy += 11;
  });
  const coExtra = [
    tmpl.panNumber  ? `PAN NO: ${tmpl.panNumber}`    : null,
    tmpl.companyPhone? `CONTACT NO: ${tmpl.companyPhone}` : null,
    tmpl.gstNumber  ? `GSTIN/UIN: ${tmpl.gstNumber}` : null,
    tmpl.companyEmail? `E-Mail: ${tmpl.companyEmail}` : null,
  ].filter(Boolean);
  coExtra.forEach(line => {
    doc.font('R').fontSize(7.5).fillColor(GR).text(line, ML+5, cy, {width:LW-10, lineBreak:false}); cy += 10;
  });

  // ── Invoice details grid (right) ──
  const detRows = [
    ['Invoice No.',        invoice.invoiceNumber||'—'],
    ['Invoice Date',       fmtDt(invoice.invoiceDate)],
    ['Due Date',           fmtDt(invoice.dueDate)],
    ['Buyer\'s Order No.', billing.billingType||'—'],
    ['Reference No.',      '—'],
    ['Dated',              fmtDt(invoice.invoiceDate)],
    ['Mode/Terms of Payment', '—'],
  ];
  const DRH = Math.floor(HDR_H / detRows.length);
  let dry = y;
  const HC = Math.floor(RW * 0.46);  // half col width
  VL(RX+HC, y, y+HDR_H, LN, 0.5);
  detRows.forEach(([k,v]) => {
    CELL(k, RX, dry, HC, DRH, {font:'R', size:7.5, color:GR});
    CELL(v, RX+HC, dry, RW-HC, DRH, {font:'B', size:7.5, color:BD});
    HL(dry+DRH, RX, PW-MR, LN, 0.4);
    dry += DRH;
  });

  HL(y+HDR_H, ML, PW-MR, LN, 0.75);
  y += HDR_H;

  // ═══ BUYER SECTION ═══
  const BY_HDR = 16;
  doc.rect(ML, y, CW, BY_HDR).fill(BG);
  CELL('Buyer (Bill to)', ML, y, CW, BY_HDR, {font:'B', size:8.5, color:BD});
  HL(y+BY_HDR, ML, PW-MR, LN, 0.75);
  y += BY_HDR;

  const BY_H = 76;
  let bly = y + 5;
  doc.font('B').fontSize(10).fillColor(BD).text(client.companyName||client.name||'—', ML+5, bly, {width:CW*0.55-10});
  bly += 14;
  const buyerLines = [
    client.address,
    client.gstNumber ? `GSTIN/UIN: ${client.gstNumber}`   : null,
    client.state     ? `State Name: ${client.state}, Code: ${client.state.substring(0,2).toUpperCase()}` : null,
    client.email     ? `E-Mail: ${client.email}`           : null,
  ].filter(Boolean);
  buyerLines.forEach(line => {
    doc.font('R').fontSize(8).fillColor(GR).text(line, ML+5, bly, {width:CW*0.55-10, lineBreak:false}); bly += 10;
  });
  HL(y+BY_H, ML, PW-MR, LN, 0.75);
  y += BY_H;

  // ═══ ITEMS TABLE HEADER ═══
  // Define columns to match template
  const itemCols = [
    {key:'sl',    label:'Sl\nNo.',                  w:26,  align:'center'},
    {key:'desc',  label:'Description of\nServices (Incl. of Tax)', w:185, align:'left'},
    {key:'hsn',   label:'HSN/\nSAC',                w:46,  align:'center'},
    {key:'qty',   label:'Quantity',                 w:52,  align:'center'},
    {key:'rate',  label:'Rate',                     w:68,  align:'right'},
    {key:'rper',  label:'Rate\nper',                w:42,  align:'center'},
    {key:'amt',   label:'Amount',                   w:CW-26-185-46-52-68-42, align:'right'},
  ];
  // calculate x positions
  let cx = ML;
  itemCols.forEach(col => { col.x = cx; cx += col.w; });

  const ITH = 28;
  doc.rect(ML, y, CW, ITH).fill(BG);
  itemCols.forEach((col,i) => {
    const ty = y + (ITH - 8*2.2)/2;
    doc.font('B').fontSize(8).fillColor(BD);
    doc.text(col.label, col.x+3, ty, {width:col.w-6, align:col.align, lineBreak:true});
    if (i>0) VL(col.x, y, y+ITH, LN, 0.5);
  });
  HL(y+ITH, ML, PW-MR, LN, 0.75);
  y += ITH;

  // ── Item row ──
  const serviceDesc = invoice.notes ||
    (project.name ? `${project.name} - Services` : 'Professional Services');
  const IROW_H = 40;
  const itemData = {
    sl:'1', desc:serviceDesc, hsn:sacCode, qty:'', rate:fmtN(taxableAmt), rper:'', amt:fmtN(taxableAmt)
  };
  itemCols.forEach((col,i) => {
    const vt = y + 4;
    doc.font('R').fontSize(8.5).fillColor(BD);
    doc.text(itemData[col.key]||'', col.x+3, vt, {width:col.w-6, align:col.align, lineBreak:true});
    if (i>0) VL(col.x, y, y+IROW_H, LN, 0.5);
  });
  HL(y+IROW_H, ML, PW-MR, LN, 0.5);
  y += IROW_H;

  // ── Tax rows (CGST/SGST) ──
  const amtCol = itemCols[itemCols.length-1];
  if (cgstAmt > 0) {
    const TAX_H = 16;
    [`CGST Output @ ${cgstRate}%`, `SGST Output @ ${sgstRate}%`].forEach((label, idx) => {
      const amt = idx===0 ? cgstAmt : sgstAmt;
      doc.font('R').fontSize(8).fillColor(BD)
        .text(label, itemCols[1].x+3, y+4, {width:240, lineBreak:false});
      // rate column
      const rateCol = itemCols[4];
      doc.font('R').fontSize(8).fillColor(BD)
        .text(`${cgstRate} %`, rateCol.x+3, y+4, {width:rateCol.w-6, align:'center', lineBreak:false});
      // amount
      doc.font('R').fontSize(8.5).fillColor(BD)
        .text(fmtN(amt), amtCol.x+3, y+4, {width:amtCol.w-6, align:'right', lineBreak:false});
      VL(amtCol.x, y, y+TAX_H, LN, 0.5);
      HL(y+TAX_H, ML, PW-MR, LN, 0.5);
      y += TAX_H;
    });
  }

  // ═══ BILL DETAILS ═══
  const BD_H = 20;
  doc.rect(ML, y, CW, BD_H).fill(BG);
  doc.font('B').fontSize(8).fillColor(BD).text('Bill Details:', ML+5, y+6, {width:80, lineBreak:false});
  doc.font('R').fontSize(8).fillColor(BD)
    .text(`New Ref  ${invoice.invoiceNumber}`, ML+90, y+6, {width:CW-90-amtCol.w-20, lineBreak:false});
  VL(amtCol.x, y, y+BD_H, LN, 0.5);
  doc.font('R').fontSize(8).fillColor(BD)
    .text(`${fmtN(totalAmt)}  Dr`, amtCol.x+3, y+6, {width:amtCol.w-6, align:'right', lineBreak:false});
  HL(y+BD_H, ML, PW-MR, LN, 0.75);
  y += BD_H;

  // ═══ TOTAL ROW ═══
  const TOT_H = 18;
  doc.rect(ML, y, CW, TOT_H).fill(BG);
  doc.font('B').fontSize(9.5).fillColor(BD)
    .text('Total', ML+5, y+4, {width:CW-amtCol.w-10, align:'right', lineBreak:false});
  VL(amtCol.x, y, y+TOT_H, LN, 0.5);
  doc.font('B').fontSize(9.5).fillColor(BD)
    .text(fmtRs(totalAmt), amtCol.x+3, y+4, {width:amtCol.w-6, align:'right', lineBreak:false});
  HL(y+TOT_H, ML, PW-MR, BD, 1);
  y += TOT_H;

  // ═══ AMOUNT IN WORDS ═══
  const AW_H = 20;
  doc.font('R').fontSize(7.5).fillColor(GR).text('Amount Chargeable (in words)', ML+5, y+3, {lineBreak:false});
  doc.font('B').fontSize(8).fillColor(BD).text(amountInWords(totalAmt), ML+5, y+12, {width:CW-60, lineBreak:false});
  doc.font('R').fontSize(7.5).fillColor(GR).text('E. & O.E', PW-MR-45, y+10, {lineBreak:false});
  HL(y+AW_H, ML, PW-MR, LN, 0.75);
  y += AW_H;

  // ═══ HSN/SAC SUMMARY TABLE ═══
  const hsnCols = [
    {label:'HSN/SAC',          w:55,  align:'center'},
    {label:'Taxable\nValue',   w:75,  align:'right'},
    {label:'CGST\nRate',       w:40,  align:'center'},
    {label:'CGST\nAmount',     w:60,  align:'right'},
    {label:'SGST/UTGST\nRate', w:50,  align:'center'},
    {label:'SGST/UTGST\nAmount',w:65, align:'right'},
    {label:'Total\nTax Amount',w:CW-55-75-40-60-50-65, align:'right'},
  ];
  let hx = ML;
  hsnCols.forEach(col => { col.x = hx; hx += col.w; });

  const HS_H = 24;
  doc.rect(ML, y, CW, HS_H).fill(BG);
  hsnCols.forEach((col,i) => {
    const ty = y + (HS_H - 7*2.4)/2;
    doc.font('B').fontSize(7.5).fillColor(BD)
      .text(col.label, col.x+3, ty, {width:col.w-6, align:col.align, lineBreak:true});
    if (i>0) VL(col.x, y, y+HS_H, LN, 0.5);
  });
  HL(y+HS_H, ML, PW-MR, LN, 0.75);
  y += HS_H;

  // HSN data row
  const HSN_R = 16;
  const hsnData = [sacCode, fmtN(taxableAmt), `${cgstRate}%`, fmtN(cgstAmt), `${sgstRate}%`, fmtN(sgstAmt), fmtN(totalTax)];
  hsnCols.forEach((col,i) => {
    doc.font('R').fontSize(8).fillColor(BD)
      .text(hsnData[i], col.x+3, y+4, {width:col.w-6, align:col.align, lineBreak:false});
    if (i>0) VL(col.x, y, y+HSN_R, LN, 0.5);
  });
  HL(y+HSN_R, ML, PW-MR, LN, 0.5);
  y += HSN_R;

  // Total row
  doc.rect(ML, y, CW, HSN_R).fill(BG);
  CELL('Total', hsnCols[0].x, y, hsnCols[0].w, HSN_R, {font:'B', size:8, align:'center', color:BD});
  CELL(fmtN(taxableAmt), hsnCols[1].x, y, hsnCols[1].w, HSN_R, {font:'B', size:8, align:'right', color:BD});
  VL(hsnCols[1].x, y, y+HSN_R, LN, 0.5);
  VL(hsnCols[2].x, y, y+HSN_R, LN, 0.5);
  CELL(fmtN(cgstAmt), hsnCols[3].x, y, hsnCols[3].w, HSN_R, {font:'B', size:8, align:'right', color:BD});
  VL(hsnCols[3].x, y, y+HSN_R, LN, 0.5);
  VL(hsnCols[4].x, y, y+HSN_R, LN, 0.5);
  CELL(fmtN(sgstAmt), hsnCols[5].x, y, hsnCols[5].w, HSN_R, {font:'B', size:8, align:'right', color:BD});
  VL(hsnCols[5].x, y, y+HSN_R, LN, 0.5);
  CELL(fmtN(totalTax), hsnCols[6].x, y, hsnCols[6].w, HSN_R, {font:'B', size:8, align:'right', color:BD});
  VL(hsnCols[6].x, y, y+HSN_R, LN, 0.5);
  HL(y+HSN_R, ML, PW-MR, BD, 0.75);
  y += HSN_R;

  // ═══ TAX AMOUNT IN WORDS ═══
  const TW_H = 16;
  doc.font('R').fontSize(7.5).fillColor(GR).text('Tax Amount (in words) : ', ML+5, y+4, {lineBreak:false});
  doc.font('B').fontSize(7.5).fillColor(BD).text(amountInWords(totalTax), ML+120, y+4, {width:CW-130, lineBreak:false});
  HL(y+TW_H, ML, PW-MR, LN, 0.75);
  y += TW_H;

  // ═══ COMPANY PAN ═══
  if (tmpl.panNumber) {
    const PN_H = 14;
    doc.font('R').fontSize(7.5).fillColor(GR).text("Company's PAN : ", ML+5, y+3, {lineBreak:false});
    doc.font('B').fontSize(7.5).fillColor(BD).text(tmpl.panNumber, ML+90, y+3, {lineBreak:false});
    HL(y+PN_H, ML, PW-MR, LN, 0.5);
    y += PN_H;
  }

  // ═══ BOTTOM: Declaration | Bank Details | Signature ═══
  const REMAIN = PH - MR - y - 20;
  const BOT_H  = Math.min(REMAIN, 100);
  const DW = Math.floor(CW * 0.42);
  const BKW= Math.floor(CW * 0.32);
  const SGW= CW - DW - BKW;
  const BKX= ML + DW;
  const SGX= BKX + BKW;

  VL(BKX, y, y+BOT_H, LN, 0.5);
  VL(SGX, y, y+BOT_H, LN, 0.5);

  // Declaration
  doc.font('B').fontSize(8).fillColor(GR).text('Declaration', ML+5, y+6, {lineBreak:false});
  doc.font('R').fontSize(7.5).fillColor(GR)
    .text(tmpl.termsConditions||'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.',
      ML+5, y+18, {width:DW-10, lineBreak:true});

  // Bank details
  doc.font('B').fontSize(8).fillColor(GR).text("Company's Bank Details", BKX+5, y+6, {lineBreak:false});
  if (tmpl.bankDetails) {
    doc.font('R').fontSize(7.5).fillColor(BD)
      .text(tmpl.bankDetails, BKX+5, y+18, {width:BKW-10, lineBreak:true});
  }

  // Signature
  doc.font('B').fontSize(8).fillColor(BD)
    .text(`for ${tmpl.companyName||''}`, SGX+5, y+6, {width:SGW-10, align:'center', lineBreak:false});
  // Signature line at bottom
  const sigLineY = y + BOT_H - 20;
  HL(sigLineY, SGX+15, PW-MR-10, BD, 0.5);
  doc.font('R').fontSize(7.5).fillColor(GR)
    .text(tmpl.signatureText||'Authorised Signatory', SGX+5, sigLineY+4, {width:SGW-10, align:'center', lineBreak:false});

  HL(y+BOT_H, ML, PW-MR, LN, 0.75);
  y += BOT_H;

  // ═══ FOOTER ═══
  doc.font('R').fontSize(7).fillColor(LG)
    .text('This is a Computer Generated Invoice', ML, y+6, {width:CW, align:'center', lineBreak:false});

  doc.end();
}


// ── Routes ────────────────────────────────────────────────────────

// GET /api/invoices — list
router.get("/", async (req, res) => {
  try {
    const { clientId, projectId, billingId, invoiceStatus, from, to, page=1, limit=50 } = req.query;
    const filter = { isDeleted:{$ne:true} };
    if (clientId)      filter.clientId      = clientId;
    if (projectId)     filter.projectId     = projectId;
    if (billingId)     filter.billingId     = billingId;
    if (invoiceStatus) filter.invoiceStatus = invoiceStatus;
    if (from||to) {
      filter.invoiceDate = {};
      if(from) filter.invoiceDate.$gte = new Date(from);
      if(to)   { const t=new Date(to); t.setHours(23,59,59,999); filter.invoiceDate.$lte=t; }
    }
    const skip = (parseInt(page)-1)*parseInt(limit);
    const [total, docs] = await Promise.all([
      Invoice.countDocuments(filter),
      Invoice.find(filter)
        .populate("clientId",  "name companyName")
        .populate("projectId", "name")
        .populate("billingId", "billingType")
        .populate("createdBy", "name")
        .sort({ createdAt:-1 }).skip(skip).limit(parseInt(limit)),
    ]);
    res.json({ success:true, data:docs, pagination:{ total, page:parseInt(page), limit:parseInt(limit), totalPages:Math.ceil(total/parseInt(limit)) } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// GET /api/invoices/reports/summary
router.get("/reports/summary", async (req, res) => {
  try {
    const { clientId, projectId, invoiceStatus, from, to } = req.query;
    const match = { isDeleted:{$ne:true} };
    if (clientId)      match.clientId      = require("mongoose").Types.ObjectId(clientId);
    if (projectId)     match.projectId     = require("mongoose").Types.ObjectId(projectId);
    if (invoiceStatus) match.invoiceStatus = invoiceStatus;
    if (from||to) {
      match.invoiceDate={};
      if(from) match.invoiceDate.$gte=new Date(from);
      if(to)   { const t=new Date(to); t.setHours(23,59,59,999); match.invoiceDate.$lte=t; }
    }
    const [byStatus, byClient, monthly, overdue] = await Promise.all([
      Invoice.aggregate([{ $match:match },{ $group:{ _id:"$invoiceStatus", count:{$sum:1}, total:{$sum:"$totalAmount"}, paid:{$sum:"$paidAmount"} } }]),
      Invoice.aggregate([
        { $match:match },
        { $group:{ _id:"$clientId", count:{$sum:1}, totalAmount:{$sum:"$totalAmount"}, paidAmount:{$sum:"$paidAmount"} } },
        { $lookup:{ from:"clients", localField:"_id", foreignField:"_id", as:"client" } },
        { $unwind:{ path:"$client", preserveNullAndEmptyArrays:true } },
        { $project:{ clientName:"$client.name", count:1, totalAmount:1, paidAmount:1, outstanding:{ $subtract:["$totalAmount","$paidAmount"] } } },
        { $sort:{ totalAmount:-1 } }, { $limit:20 },
      ]),
      Invoice.aggregate([
        { $match:{ ...match, invoiceStatus:{ $ne:"Cancelled" } } },
        { $group:{ _id:{ year:{ $year:"$invoiceDate" }, month:{ $month:"$invoiceDate" } }, count:{$sum:1}, total:{$sum:"$totalAmount"}, paid:{$sum:"$paidAmount"} } },
        { $sort:{ "_id.year":-1, "_id.month":-1 } }, { $limit:12 },
      ]),
      Invoice.aggregate([{ $match:{ ...match, invoiceStatus:{ $in:["Generated","Sent"] }, dueDate:{ $lt:new Date() } } },{ $group:{ _id:null, count:{$sum:1}, total:{$sum:"$totalAmount"} } }]),
    ]);
    res.json({ success:true, data:{ byStatus, byClient, monthly, overdue:overdue[0]||{count:0,total:0} } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// GET /api/invoices/:id
router.get("/:id", async (req, res) => {
  try {
    const doc = await Invoice.findOne({ _id:req.params.id, isDeleted:{$ne:true} })
      .populate("clientId").populate("projectId","name projectType")
      .populate("billingId").populate("invoiceTemplateId").populate("createdBy","name");
    if (!doc) return res.status(404).json({ success:false, message:"Invoice not found." });
    const payments = await Payment.find({ invoiceId:doc._id, isDeleted:{$ne:true} }).populate("enteredBy","name");
    res.json({ success:true, data:{ ...doc.toJSON(), payments } });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// POST /api/invoices
router.post("/", async (req, res) => {
  try {
    const { clientId, projectId, billingId, invoiceDate, dueDate, amount, taxAmount, notes, invoiceTemplateId } = req.body;
    if (!clientId || !amount) return res.status(400).json({ success:false, message:"clientId and amount are required." });
    const tax=parseFloat(taxAmount)||0, total=(parseFloat(amount)||0)+tax;
    const doc = await Invoice.create({
      clientId, projectId:projectId||null, billingId:billingId||null,
      invoiceDate:invoiceDate||new Date(), dueDate:dueDate||null,
      amount:parseFloat(amount), taxAmount:tax, totalAmount:total,
      invoiceStatus:"Draft", invoiceTemplateId:invoiceTemplateId||null,
      notes:notes||"", createdBy:req.user._id,
    });
    const pop = await Invoice.findById(doc._id).populate("clientId","name").populate("projectId","name").populate("billingId","billingType");
    res.status(201).json({ success:true, message:"Invoice created.", data:pop });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// PUT /api/invoices/:id
router.put("/:id", async (req, res) => {
  try {
    const doc = await Invoice.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!doc) return res.status(404).json({ success:false, message:"Invoice not found." });
    if (doc.invoiceStatus==="Paid") return res.status(400).json({ success:false, message:"Cannot edit a paid invoice." });
    const fields = ["invoiceDate","dueDate","amount","taxAmount","totalAmount","invoiceStatus","notes","invoiceTemplateId","projectId"];
    fields.forEach(f => { if (req.body[f]!==undefined) doc[f]=req.body[f]; });
    if (req.body.amount!==undefined||req.body.taxAmount!==undefined) {
      const a=parseFloat(req.body.amount??doc.amount)||0, t=parseFloat(req.body.taxAmount??doc.taxAmount)||0;
      doc.amount=a; doc.taxAmount=t; doc.totalAmount=a+t;
    }
    await doc.save();
    res.json({ success:true, message:"Invoice updated.", data:doc });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// DELETE /api/invoices/:id
router.delete("/:id", async (req, res) => {
  try {
    const doc = await Invoice.findOne({ _id:req.params.id, isDeleted:{$ne:true} });
    if (!doc) return res.status(404).json({ success:false, message:"Invoice not found." });
    if (doc.invoiceStatus==="Paid") return res.status(400).json({ success:false, message:"Cannot delete a paid invoice." });
    doc.isDeleted=true; await doc.save();
    res.json({ success:true, message:"Invoice deleted." });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

// GET /api/invoices/:id/pdf
router.get("/:id/pdf", async (req, res) => {
  try {
    if (!req.user && req.query.token) {
      try {
        const jwt=require("jsonwebtoken"), User=require("../models/User");
        const decoded=jwt.verify(req.query.token,process.env.JWT_SECRET);
        req.user=await User.findById(decoded.id).select("-password");
      } catch { return res.status(401).json({ success:false, message:"Invalid token." }); }
    }
    if (!req.user) return res.status(401).json({ success:false, message:"Access denied. No token provided." });
    if (req.user.role!=="admin") return res.status(403).json({ success:false, message:"Admin only." });

    const invoice = await Invoice.findOne({ _id:req.params.id, isDeleted:{$ne:true} })
      .populate("clientId").populate("projectId").populate("billingId").populate("invoiceTemplateId");
    if (!invoice) return res.status(404).json({ success:false, message:"Invoice not found." });
    let tmpl = invoice.invoiceTemplateId;
    if (!tmpl) tmpl = await InvoiceTemplate.findOne({ isDefault:true, isDeleted:{$ne:true} });
    await generateInvoicePDF(invoice, tmpl, res, req.query.preview!=="1");
    if (invoice.invoiceStatus==="Draft")
      await Invoice.findByIdAndUpdate(invoice._id, { invoiceStatus:"Generated" });
  } catch(e) { console.error(e); res.status(500).json({ success:false, message:e.message }); }
});

// POST /api/invoices/:id/send-email
router.post("/:id/send-email", async (req, res) => {
  try {
    const invoice = await Invoice.findOne({ _id:req.params.id, isDeleted:{$ne:true} })
      .populate("clientId").populate("projectId").populate("billingId").populate("invoiceTemplateId");
    if (!invoice) return res.status(404).json({ success:false, message:"Invoice not found." });
    const clientEmail = invoice.clientId?.email;
    if (!clientEmail) return res.status(400).json({ success:false, message:"Client has no email address." });
    let tmpl=invoice.invoiceTemplateId;
    if (!tmpl) tmpl=await InvoiceTemplate.findOne({ isDefault:true, isDeleted:{$ne:true} });
    const fmtINR2=n=>'₹'+((n||0).toLocaleString('en-IN',{minimumFractionDigits:2}));
    const fmtD2=d=>d?new Date(d).toLocaleDateString('en-IN'):'—';
    const { sendEmail } = require("../utils/emailService");
    await sendEmail({
      to:clientEmail,
      subject:`Tax Invoice ${invoice.invoiceNumber} from ${tmpl?.companyName||'Us'}`,
      html:`<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
        <div style="background:#003580;padding:20px;color:#fff"><h2 style="margin:0">Tax Invoice ${invoice.invoiceNumber}</h2><p style="margin:4px 0 0">${tmpl?.companyName||''}</p></div>
        <div style="padding:24px;background:#f9f9f9">
          <p>Dear ${invoice.clientId?.contactPerson||invoice.clientId?.name||'Client'},</p>
          <table style="width:100%;border-collapse:collapse">
            <tr><td style="padding:8px;border:1px solid #ddd"><strong>Invoice #</strong></td><td style="padding:8px;border:1px solid #ddd">${invoice.invoiceNumber}</td></tr>
            <tr><td style="padding:8px;border:1px solid #ddd"><strong>Invoice Date</strong></td><td style="padding:8px;border:1px solid #ddd">${fmtD2(invoice.invoiceDate)}</td></tr>
            <tr><td style="padding:8px;border:1px solid #ddd"><strong>Due Date</strong></td><td style="padding:8px;border:1px solid #ddd">${fmtD2(invoice.dueDate)}</td></tr>
            <tr><td style="padding:8px;border:1px solid #ddd"><strong>Amount</strong></td><td style="padding:8px;border:1px solid #ddd">${fmtINR2(invoice.amount)}</td></tr>
            ${invoice.taxAmount>0?`<tr><td style="padding:8px;border:1px solid #ddd"><strong>Tax</strong></td><td style="padding:8px;border:1px solid #ddd">${fmtINR2(invoice.taxAmount)}</td></tr>`:''}
            <tr style="background:#003580;color:#fff"><td style="padding:8px"><strong>Total Amount</strong></td><td style="padding:8px"><strong>${fmtINR2(invoice.totalAmount)}</strong></td></tr>
          </table>
          ${tmpl?.bankDetails?`<div style="margin-top:16px;padding:12px;background:#fff;border:1px solid #ddd"><strong>Bank Details:</strong><br><pre style="margin:8px 0;font-size:13px">${tmpl.bankDetails}</pre></div>`:''}
          ${req.body.message?`<p style="margin-top:16px">${req.body.message}</p>`:''}
        </div>
        <div style="padding:14px;background:#333;color:#999;font-size:12px;text-align:center">${tmpl?.footerText||'Thank you for your business!'}</div>
      </div>`,
    });
    await Invoice.findByIdAndUpdate(invoice._id, { invoiceStatus:"Sent" });
    res.json({ success:true, message:`Invoice emailed to ${clientEmail}` });
  } catch(e) { res.status(500).json({ success:false, message:e.message }); }
});

module.exports = router;
