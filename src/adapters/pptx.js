// A PowerPoint file: one picture a slide, with the speaker's notes. Written by hand on top of zip.js.
import { buildZip } from "./zip.js";

const WIDTH = 12192000; // EMU: a 13.33 inch wide slide
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const escape = (value) => String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const relations = (items) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${RELS}/${type}" Target="${target}"/>`).join("")}</Relationships>`;
const tree = (shapes = "") => `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree></p:cSld>`;
const CLRMAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const line = '<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>';
const theme = (name) => `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${name}"><a:themeElements><a:clrScheme name="Skizz"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1E1E2E"/></a:dk2><a:lt2><a:srgbClr val="F1F3F5"/></a:lt2><a:accent1><a:srgbClr val="6965DB"/></a:accent1><a:accent2><a:srgbClr val="FF8787"/></a:accent2><a:accent3><a:srgbClr val="69DB7C"/></a:accent3><a:accent4><a:srgbClr val="FCC419"/></a:accent4><a:accent5><a:srgbClr val="4DABF7"/></a:accent5><a:accent6><a:srgbClr val="FFA94D"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Skizz"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Skizz"><a:fillStyleLst>${fill}${fill}${fill}</a:fillStyleLst><a:lnStyleLst>${line}${line}${line}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${fill}${fill}${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

/**
 * @param {{ jpeg: Uint8Array, width: number, height: number, background?: string, notes?: string }[]} slides
 * @returns {Uint8Array}
 */
export function buildPptx(slides) {
  const height = slides.length ? Math.round((WIDTH * slides[0].height) / slides[0].width) : 6858000;
  const withNotes = slides.map((slide, i) => (slide.notes?.trim() ? i + 1 : 0));
  const files = [];
  const add = (name, data) => files.push({ name, data });
  const slideIds = slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${10 + i}"/>`).join("");

  const types = [
    ["/ppt/presentation.xml", "presentationml.presentation.main"], ["/ppt/slideMasters/slideMaster1.xml", "presentationml.slideMaster"],
    ["/ppt/slideLayouts/slideLayout1.xml", "presentationml.slideLayout"], ["/ppt/notesMasters/notesMaster1.xml", "presentationml.notesMaster"],
    ["/ppt/theme/theme1.xml", "theme"], ["/ppt/theme/theme2.xml", "theme"],
    ...slides.map((_, i) => [`/ppt/slides/slide${i + 1}.xml`, "presentationml.slide"]),
    ...withNotes.filter(Boolean).map((n) => [`/ppt/notesSlides/notesSlide${n}.xml`, "presentationml.notesSlide"]),
  ].map(([part, kind]) => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.${kind}+xml"/>`).join("");
  add("[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/>${types}</Types>`);
  add("_rels/.rels", relations([["rId1", "officeDocument", "ppt/presentation.xml"]]));
  add("ppt/presentation.xml", `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst><p:sldIdLst>${slideIds}</p:sldIdLst><p:sldSz cx="${WIDTH}" cy="${height}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  add("ppt/_rels/presentation.xml.rels", relations([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ["rId2", "notesMaster", "notesMasters/notesMaster1.xml"], ["rId3", "theme", "theme/theme1.xml"], ...slides.map((_, i) => [`rId${10 + i}`, "slide", `slides/slide${i + 1}.xml`])]));
  add("ppt/slideMasters/slideMaster1.xml", `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>${CLRMAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`);
  add("ppt/slideMasters/_rels/slideMaster1.xml.rels", relations([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]]));
  add("ppt/slideLayouts/slideLayout1.xml", `${XML}<p:sldLayout ${NS} type="blank" preserve="1">${tree().replace("<p:cSld>", '<p:cSld name="Blank">')}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
  add("ppt/slideLayouts/_rels/slideLayout1.xml.rels", relations([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]));
  const notesBody = '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>';
  add("ppt/notesMasters/notesMaster1.xml", `${XML}<p:notesMaster ${NS}>${tree(notesBody)}${CLRMAP}</p:notesMaster>`);
  add("ppt/notesMasters/_rels/notesMaster1.xml.rels", relations([["rId1", "theme", "../theme/theme2.xml"]]));
  add("ppt/theme/theme1.xml", theme("Skizz"));
  add("ppt/theme/theme2.xml", theme("Skizz notes"));

  slides.forEach((slide, i) => {
    const n = i + 1;
    // As large as the page allows, centred: the page takes the first slide's shape, the others keep theirs.
    const scale = Math.min(WIDTH / slide.width, height / slide.height);
    const [cx, cy] = [Math.round(slide.width * scale), Math.round(slide.height * scale)];
    const picture = `<p:pic><p:nvPicPr><p:cNvPr id="2" name="Slide ${n}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${Math.round((WIDTH - cx) / 2)}" y="${Math.round((height - cy) / 2)}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    const [, colour] = slide.background?.match(/^#([0-9a-f]{6})$/i) ?? []; // behind the picture, where it does not reach
    const page = colour ? tree(picture).replace("<p:cSld>", `<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${colour}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`) : tree(picture);
    add(`ppt/slides/slide${n}.xml`, `${XML}<p:sld ${NS}>${page}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
    add(`ppt/slides/_rels/slide${n}.xml.rels`, relations([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "image", `../media/image${n}.jpg`], ...(withNotes[i] ? [["rId3", "notesSlide", `../notesSlides/notesSlide${n}.xml`]] : [])]));
    add(`ppt/media/image${n}.jpg`, slide.jpeg);
    if (!withNotes[i]) return;
    const paragraphs = slide.notes.split(/\r?\n/).map((l) => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${escape(l)}</a:t></a:r></a:p>`).join("");
    const body = notesBody.replace('<a:p><a:endParaRPr lang="en-US"/></a:p>', paragraphs).replace('<p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>', "<p:spPr/>");
    add(`ppt/notesSlides/notesSlide${n}.xml`, `${XML}<p:notes ${NS}>${tree(body)}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`);
    add(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, relations([["rId1", "notesMaster", "../notesMasters/notesMaster1.xml"], ["rId2", "slide", `../slides/slide${n}.xml`]]));
  });
  return buildZip(files);
}
