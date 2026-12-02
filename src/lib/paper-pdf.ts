/** Turns an on-screen printable paper (blocks marked data-pdf-block) into an A4 PDF download. Browser only. */
export async function downloadPaperPdf(root: HTMLElement, fileName: string) {
  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import("jspdf"), import("html2canvas-pro")]);
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const pageW = 210, pageH = 297, margin = 12, usableW = pageW - margin * 2;
  let y = margin;
  const blocks = Array.from(root.querySelectorAll<HTMLElement>("[data-pdf-block]"));
  for (const block of blocks) {
    const canvas = await html2canvas(block, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false });
    const h = (canvas.height * usableW) / canvas.width;
    const maxH = pageH - margin * 2;
    if (y + h > pageH - margin && y > margin) { pdf.addPage(); y = margin; }
    // A block taller than a page (a long passage) is sliced across pages.
    if (h > maxH) {
      const sliceRows = Math.floor((maxH / h) * canvas.height);
      for (let top = 0; top < canvas.height; top += sliceRows) {
        const part = document.createElement("canvas");
        part.width = canvas.width; part.height = Math.min(sliceRows, canvas.height - top);
        part.getContext("2d")?.drawImage(canvas, 0, top, canvas.width, part.height, 0, 0, canvas.width, part.height);
        const ph = (part.height * usableW) / part.width;
        if (top > 0) { pdf.addPage(); y = margin; }
        pdf.addImage(part.toDataURL("image/jpeg", 0.9), "JPEG", margin, y, usableW, ph);
        y += ph + 3;
      }
      continue;
    }
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.9), "JPEG", margin, y, usableW, h);
    y += h + 3;
  }
  pdf.save(fileName);
}
