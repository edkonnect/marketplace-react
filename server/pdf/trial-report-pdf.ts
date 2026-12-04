import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';

export interface TrialReportData {
  studentName: string;
  courseTitle?: string;
  sessionDate?: string;
  tutorName?: string;
  summary?: string;
  topics: { section: string; items: string[] }[];
  ratings: { label: string; score: number; scoreLabel: string; description: string }[];
  wrap: { label: string; text: string }[];
  dates: { label: string; value: string }[];
}

// ---- Brand ----
const NAVY = '#12306b';
const BLUE = '#1d4ed8';
const INK = '#1f2937';
const MUTED = '#6b7280';
const LINE = '#e5e7eb';
const SOFT = '#f6f8fc';
const scoreColor = (n: number) => (n >= 3 ? '#15803d' : n === 2 ? '#b45309' : '#b91c1c');
const scoreTint = (n: number) => (n >= 3 ? '#dcfce7' : n === 2 ? '#fef3c7' : '#fee2e2');

const PAGE_W = 595.28;
const M = 48;
const W = PAGE_W - M * 2;
const FOOTER_Y = 806;
const BOTTOM = 790;

// Fonts: Lato from server/pdf/fonts if present, otherwise built-in Helvetica.
function findFontDir(): string | null {
  const candidates: string[] = [];
  try {
    if (typeof __dirname !== 'undefined') candidates.push(path.join(__dirname, 'fonts'));
  } catch {}
  candidates.push(path.join(process.cwd(), 'server', 'pdf', 'fonts'));
  candidates.push(path.join(process.cwd(), 'fonts'));
  for (const c of candidates) {
    try {
      if (fs.existsSync(path.join(c, 'Lato-Regular.ttf')) && fs.existsSync(path.join(c, 'Lato-Bold.ttf'))) return c;
    } catch {}
  }
  return null;
}

export function generateTrialReportPDF(data: TrialReportData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 0, bottom: 0, left: M, right: M },
      bufferPages: true,
      info: {
        Title: `SAT Trial Session Report - ${data.studentName}`,
        Author: 'EdKonnect Academy',
        Subject: 'SAT trial session report',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // ---- fonts ----
    let F = { reg: 'Helvetica', bold: 'Helvetica-Bold', light: 'Helvetica', black: 'Helvetica-Bold' };
    const fdir = findFontDir();
    if (fdir) {
      try {
        doc.registerFont('L-Reg', path.join(fdir, 'Lato-Regular.ttf'));
        doc.registerFont('L-Bold', path.join(fdir, 'Lato-Bold.ttf'));
        const hasLight = fs.existsSync(path.join(fdir, 'Lato-Light.ttf'));
        const hasBlack = fs.existsSync(path.join(fdir, 'Lato-Black.ttf'));
        if (hasLight) doc.registerFont('L-Light', path.join(fdir, 'Lato-Light.ttf'));
        if (hasBlack) doc.registerFont('L-Black', path.join(fdir, 'Lato-Black.ttf'));
        F = { reg: 'L-Reg', bold: 'L-Bold', light: hasLight ? 'L-Light' : 'L-Reg', black: hasBlack ? 'L-Black' : 'L-Bold' };
      } catch {}
    }

    let y = 0;
    const heightOf = (t: string, size: number, font: string, width: number, lineGap = 0) => {
      doc.font(font).fontSize(size);
      return doc.heightOfString(t, { width, lineGap });
    };
    const newPage = () => {
      doc.addPage();
      y = 56;
    };
    const ensure = (h: number) => {
      if (y + h > BOTTOM) newPage();
    };
    const sectionTitle = (title: string) => {
      ensure(60);
      y += 22;
      doc.rect(M, y + 1, 3, 13).fill(BLUE);
      doc.font(F.bold).fontSize(10.5).fillColor(NAVY).text(title.toUpperCase(), M + 11, y + 2, { width: W, characterSpacing: 1.1, lineBreak: false });
      y += 26;
    };

    // ================= HEADER =================
    const meta: { label: string; value: string }[] = [
      { label: 'STUDENT', value: data.studentName },
      { label: 'COURSE', value: data.courseTitle || '' },
      { label: 'SESSION', value: data.sessionDate || '' },
      { label: 'TUTOR', value: data.tutorName || '' },
    ].filter((m) => m.value);

    const headerH = 196;
    doc.rect(0, 0, PAGE_W, headerH).fill(NAVY);
    doc.rect(0, headerH - 5, PAGE_W, 5).fill(BLUE);
    doc.fillColor('#bfd3ff').font(F.bold).fontSize(9.5).text('EDKONNECT ACADEMY', M, 34, { width: W, characterSpacing: 2.2, lineBreak: false });
    doc.fillColor('#ffffff').font(F.bold).fontSize(27).text('SAT Trial Session Report', M, 52, { width: W, lineBreak: false });
    doc.fillColor('#c7d6f5').font(F.reg).fontSize(11).text('A summary of your child\u2019s trial session and our recommendations', M, 88, { width: W, lineBreak: false });

    // meta grid (2 columns)
    const colW = (W - 20) / 2;
    let gy = 124;
    meta.forEach((m, i) => {
      const col = i % 2;
      if (col === 0 && i > 0) gy += 34;
      const gx = M + col * (colW + 20);
      doc.fillColor('#93b0ee').font(F.bold).fontSize(7.5).text(m.label, gx, gy, { width: colW, characterSpacing: 1.2, lineBreak: false });
      doc.fillColor('#ffffff').font(F.bold).fontSize(11).text(m.value, gx, gy + 11, { width: colW, height: 14, ellipsis: true, lineBreak: false });
    });
    y = headerH;

    // ================= 1. SUMMARY =================
    if (data.summary && data.summary.trim()) {
      const s = data.summary.trim();
      sectionTitle('Session summary');
      const th = heightOf(s, 11, F.reg, W - 36, 4);
      if (th > 500) {
        doc.font(F.reg).fontSize(11).fillColor(INK).text(s, M, y, { width: W, lineGap: 4 });
        y = doc.y + 6;
      } else {
        ensure(th + 30);
        doc.rect(M, y, W, th + 30).fill(SOFT);
        doc.rect(M, y, 4, th + 30).fill(BLUE);
        doc.font(F.reg).fontSize(11).fillColor(INK).text(s, M + 20, y + 15, { width: W - 36, lineGap: 4 });
        y += th + 30 + 4;
      }
    }

    // ================= 2. OBSERVATION =================
    if (data.ratings.length) {
      sectionTitle('Student observation');
      for (const r of data.ratings) {
        const dh = heightOf(r.description, 10, F.reg, W - 36, 3);
        const ch = 18 + 16 + 12 + 6 + dh + 16;
        ensure(ch + 10);
        doc.roundedRect(M, y, W, ch, 5).lineWidth(0.8).fillAndStroke('#ffffff', LINE);
        doc.font(F.bold).fontSize(11.5).fillColor(INK).text(r.label, M + 18, y + 16, { width: W - 190, lineBreak: false });
        // score pill
        const pillText = `${r.score}/3  ${r.scoreLabel}`;
        doc.font(F.bold).fontSize(9);
        const pw = doc.widthOfString(pillText) + 24;
        doc.roundedRect(M + W - 18 - pw, y + 13, pw, 20, 10).fill(scoreTint(r.score));
        doc.fillColor(scoreColor(r.score)).text(pillText, M + W - 18 - pw, y + 19, { width: pw, align: 'center', lineBreak: false });
        // bar
        const by = y + 44;
        const segW = (W - 36 - 8) / 3;
        for (let i = 1; i <= 3; i++) {
          doc.roundedRect(M + 18 + (i - 1) * (segW + 4), by, segW, 5, 2.5).fill(i <= r.score ? scoreColor(r.score) : '#e5e7eb');
        }
        doc.font(F.reg).fontSize(10).fillColor('#4b5563').text(r.description, M + 18, by + 16, { width: W - 36, lineGap: 3 });
        y += ch + 10;
      }
    }

    // ================= 3. TOPICS =================
    const groups = data.topics.filter((g) => g.items.length > 0);
    if (groups.length) {
      sectionTitle('Topics covered');
      for (const g of groups) {
        ensure(64);
        doc.font(F.bold).fontSize(11).fillColor(INK).text(g.section, M, y, { width: W, lineBreak: false });
        y += 22;
        let cx = M;
        for (const item of g.items) {
          doc.font(F.reg).fontSize(10);
          const tw = doc.widthOfString(item) + 26;
          if (cx + tw > M + W) {
            cx = M;
            y += 31;
          }
          ensure(31);
          doc.roundedRect(cx, y, tw, 23, 11.5).lineWidth(0.8).fillAndStroke('#eff4ff', '#c3d4fb');
          doc.fillColor('#1e3a8a').font(F.reg).fontSize(10).text(item, cx + 13, y + 6.5, { width: tw - 26, lineBreak: false });
          cx += tw + 8;
        }
        y += 23 + 16;
      }
    }

    // ================= 4. WRAP-UP =================
    const wrap = data.wrap.filter((w) => w.text && w.text.trim());
    if (wrap.length) {
      sectionTitle('Session wrap-up');
      for (const w of wrap) {
        const lower = w.label.toLowerCase();
        const color = lower.includes('win') ? '#15803d' : lower.includes('bottleneck') ? '#b45309' : BLUE;
        const text = w.text.trim();
        const th = heightOf(text, 11, F.reg, W - 40, 3);
        const ch = 16 + 11 + 8 + th + 16;
        ensure(ch + 10);
        doc.rect(M, y, W, ch).fill(SOFT);
        doc.rect(M, y, 4, ch).fill(color);
        doc.font(F.bold).fontSize(8).fillColor(color).text(w.label.toUpperCase(), M + 20, y + 16, { width: W - 40, characterSpacing: 1, lineBreak: false });
        doc.font(F.reg).fontSize(11).fillColor(INK).text(text, M + 20, y + 35, { width: W - 40, lineGap: 3 });
        y += ch + 10;
      }
    }

    // ================= 5. KEY DATES =================
    const dates = data.dates.filter((d) => d.value);
    if (dates.length) {
      sectionTitle('Key dates');
      const cols = 3;
      const gap = 12;
      const bw = (W - gap * (cols - 1)) / cols;
      const bh = 50;
      dates.forEach((d, i) => {
        const col = i % cols;
        if (col === 0) {
          if (i > 0) y += bh + gap;
          ensure(bh + 4);
        }
        const x = M + col * (bw + gap);
        doc.roundedRect(x, y, bw, bh, 5).lineWidth(0.8).fillAndStroke('#ffffff', LINE);
        doc.font(F.reg).fontSize(8.5).fillColor(MUTED).text(d.label, x + 14, y + 11, { width: bw - 28, lineBreak: false });
        doc.font(F.bold).fontSize(11.5).fillColor(INK).text(d.value, x + 14, y + 26, { width: bw - 28, lineBreak: false });
      });
      y += bh + 10;
    }

    // ================= CLOSING NOTE =================
    ensure(70);
    y += 22;
    const note = 'Thank you for choosing EdKonnect Academy. If you have any questions about this report or the next steps, simply reply to this email and we will be happy to help.';
    const nh = heightOf(note, 10, F.reg, W - 40, 3);
    ensure(nh + 28);
    doc.roundedRect(M, y, W, nh + 28, 5).fill('#eef3ff');
    doc.font(F.reg).fontSize(10).fillColor(NAVY).text(note, M + 20, y + 14, { width: W - 40, lineGap: 3 });
    y += nh + 28;

    // ================= FOOTERS (every page) =================
    const range = doc.bufferedPageRange();
    const preparedBy = `Prepared by ${data.tutorName || 'your EdKonnect tutor'}${data.courseTitle ? ' \u2022 ' + data.courseTitle : ''}`;
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.moveTo(M, FOOTER_Y - 8).lineTo(M + W, FOOTER_Y - 8).lineWidth(0.6).strokeColor(LINE).stroke();
      doc.font(F.reg).fontSize(8).fillColor(MUTED);
      doc.text(`EdKonnect Academy  \u2022  ${preparedBy}`, M, FOOTER_Y, { width: W - 60, height: 10, lineBreak: false, ellipsis: true });
      doc.text(`Page ${i - range.start + 1} of ${range.count}`, M + W - 60, FOOTER_Y, { width: 60, align: 'right', lineBreak: false });
    }

    doc.end();
  });
}