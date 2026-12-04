import { load } from "cheerio";
import { AppError } from "./errors.js";
const clean = (s) => s.replace(/\s+/g, " ").trim();
const cells = ($, row) => $(row).children("th,td").toArray();
const rows = (table) =>
  table
    .children("tr")
    .add(table.children("thead,tbody,tfoot").children("tr"))
    .toArray();
const courseCode = /\b[A-Z]{3,5}\d{3,4}[A-Z]?\b/;
const weekday =
  /^(MON|TUE|WED|THU|FRI|SAT|SUN)(?:DAY|SDAY|NESDAY|RSDAY|URDAY)?$/i;
const dayName = (s) => (weekday.test(s) ? s.slice(0, 3).toUpperCase() : null);
export function clockMinutes(text) {
  const m = /^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i.exec(clean(text));
  if (!m) return null;
  let h = Number(m[1]);
  const minute = Number(m[2]);
  if (minute > 59 || h > 23 || (m[3] && (h < 1 || h > 12))) return null;
  if (m[3]) h = (h % 12) + (/PM/i.test(m[3]) ? 12 : 0);
  return h * 60 + minute;
}
export function parseRegisteredCourses(html) {
  const $ = load(html),
    courses = new Map();
  $("#studentDetailsList table")
    .first()
    .each((_, table) => {
      const rs = rows($(table));
      const header = rs.findIndex((r) =>
        cells($, r).some((c) =>
          /^course$|course (title|name)/i.test(clean($(c).text())),
        ),
      );
      if (header < 0) return;
      const headings = cells($, rs[header]).map((c) =>
        clean($(c).text()).toLowerCase(),
      );
      const ci = headings.findIndex((h) =>
        /^course$|course (title|name)/.test(h),
      );
      const cr = headings.findIndex((h) =>
        /credit|l\s*t\s*p\s*j\s*c|^c$/.test(h),
      );
      const sl = headings.findIndex((h) => h.includes("slot"));
      const fa = headings.findIndex((h) => h.includes("faculty"));
      for (const row of rs.slice(header + 1)) {
        const value = cells($, row).map((c) => clean($(c).text()));
        const code = value.join(" ").match(courseCode)?.[0];
        if (!code) continue;
        const raw = value[ci] || "";
        const creditText = value[cr]?.trim().split(/\s+/).at(-1) || "";
        const credits =
          /^\d+(?:\.\d+)?$/.test(creditText) && Number(creditText) <= 40
            ? Number(creditText)
            : null;
        const type = raw.match(/\(([^)]+)\)\s*$/)?.[1] || "";
        const slotVenue = (value[sl] || "").split(/\s*-\s*/);
        courses.set(code, {
          code,
          title: raw
            .replace(courseCode, "")
            .replace(/^\s*-\s*/, "")
            .replace(/\s*\([^)]*\)\s*$/, "")
            .trim(),
          type,
          credits,
          slot: slotVenue[0] || "",
          venue: slotVenue.slice(1).join("-"),
          faculty: value[fa] || "",
        });
      }
    });
  return [...courses.values()];
}
export function parseStudentIdentity(html) {
  const $ = load(html);
  const profile = {};

  // 1. Direct label check for VTOP header card
  const topName = clean(
    $(
      ".col-4 p, .col-xs-4 p, .card p[style*='font-weight: bold'], .card p, label[style*='font-size'][style*='bold'], .col-md-10 > label:first-child",
    )
      .first()
      .text(),
  );
  if (topName && !/loading|please wait/i.test(topName)) {
    profile.name = topName;
  }

  const vmailLabel = clean(
    $('label[for="vmail"]').text() ||
      $('label[for="vitmail"]').parent().find('label[for="vmail"]').text() ||
      "",
  );
  if (vmailLabel && !/vit\s*email/i.test(vmailLabel)) {
    profile.email = vmailLabel;
  }

  const regnoLabel = clean(
    $('label[for="no"]').text() ||
      $('label[for="regno"]').parent().find('label[for="no"]').text() ||
      "",
  );
  if (
    regnoLabel &&
    !/register\s*number|application/i.test(regnoLabel)
  ) {
    profile.registration = regnoLabel;
  }

  const hiddenReg = clean(
    $('#authorizedIDX, input[name="authorizedID"], input[name="authorizedIDX"]').val() ||
      "",
  );
  if (hiddenReg && !profile.registration) {
    profile.registration = hiddenReg;
  }

  const branchLabel = clean(
    $('label[for="branchno"]').text() ||
      $('label[for="branch"]').parent().find('label[for="branchno"]').text() ||
      "",
  );
  if (branchLabel && !/program/i.test(branchLabel)) {
    profile.branch = branchLabel;
  }

  const schoolLabel = clean(
    $('label[for="schoolno"]').text() ||
      $('label[for="schoolname"]').parent().find('label[for="schoolno"]').text() ||
      "",
  );
  if (schoolLabel && !/school\s*name/i.test(schoolLabel)) {
    profile.school = schoolLabel;
  }

  let studentPhoto =
    $("#img_stud_photo, .col-4 img, .col-xs-4 img, .card img")
      .first()
      .attr("src") || "";
  if (studentPhoto) {
    if (studentPhoto.startsWith("data:null;base64,")) {
      studentPhoto = studentPhoto.replace(
        "data:null;base64,",
        "data:image/jpeg;base64,",
      );
    } else if (studentPhoto.startsWith("data:jpg;base64,")) {
      studentPhoto = studentPhoto.replace(
        "data:jpg;base64,",
        "data:image/jpeg;base64,",
      );
    }
    if (studentPhoto.length > 20) {
      profile.photo = studentPhoto.trim();
    }
  }

  // 2. Parse Proctor Information
  const proctorContainer = $(
    "#collapseFour, .accordion-item:contains('PROCTOR INFORMATION'), table:has(td:contains('FACULTY ID'))",
  ).first();
  if (proctorContainer.length) {
    const proctor = {};
    proctorContainer.find("tr").each((_, row) => {
      const rawValues = cells($, row).map((c) => clean($(c).text()));
      const values = rawValues.filter((c) => c && c !== ":" && c !== "-");
      for (let i = 0; i < values.length - 1; i++) {
        const label = values[i].replace(/[:.]/g, "").trim().toUpperCase();
        const val = values[i + 1]?.replace(/^[:\-\s]+/, "").trim();
        if (!val || val === ":" || val === "-") continue;

        if (/FACULTY\s*ID/i.test(label) && !proctor.id) proctor.id = val;
        if (/FACULTY\s*NAME/i.test(label) && !proctor.name) proctor.name = val;
        if (
          /FACULTY\s*DESIGNATION|DESIGNATION/i.test(label) &&
          !proctor.designation
        )
          proctor.designation = val;
        if (/^SCHOOL$/i.test(label) && !proctor.school) proctor.school = val;
        if (/^CABIN$/i.test(label) && !proctor.cabin) proctor.cabin = val;
        if (
          /FACULTY\s*DEPARTMENT|DEPARTMENT/i.test(label) &&
          !proctor.department
        )
          proctor.department = val;
        if (/FACULTY\s*EMAIL|EMAIL/i.test(label) && !proctor.email)
          proctor.email = val;
        if (/FACULTY\s*INTERCOM|INTERCOM/i.test(label) && !proctor.intercom)
          proctor.intercom = val;
        if (
          /FACULTY\s*MOBILE(?:\s*NUMBER)?|MOBILE/i.test(label) &&
          !proctor.mobile
        )
          proctor.mobile = val;
      }
    });
    let proctorImg = proctorContainer.find("img").attr("src") || "";
    if (proctorImg) {
      if (proctorImg.startsWith("data:null;base64,")) {
        proctorImg = proctorImg.replace(
          "data:null;base64,",
          "data:image/jpeg;base64,",
        );
      } else if (proctorImg.startsWith("data:jpg;base64,")) {
        proctorImg = proctorImg.replace(
          "data:jpg;base64,",
          "data:image/jpeg;base64,",
        );
      }
      if (proctorImg.length > 20) {
        proctor.photo = proctorImg.trim();
      }
    }
    if (Object.keys(proctor).length) {
      profile.proctor = proctor;
    }
  }

  // 3. Parse Hostel Information
  const hostelContainer = $(
    "#collapseFive, .accordion-item:contains('HOSTEL INFORMATION')",
  ).first();
  if (hostelContainer.length) {
    const hostel = {};
    hostelContainer.find("tr").each((_, row) => {
      const rawValues = cells($, row).map((c) => clean($(c).text()));
      const values = rawValues.filter((c) => c && c !== ":" && c !== "-");
      for (let i = 0; i < values.length - 1; i++) {
        const label = values[i].replace(/[:.]/g, "").trim().toUpperCase();
        const val = values[i + 1]?.replace(/^[:\-\s]+/, "").trim();
        if (!val || val === ":" || val === "-") continue;

        if (/APPLICATION\s*NUMBER/i.test(label) && !hostel.applicationNumber)
          hostel.applicationNumber = val;
        if (/REGISTER\s*NUMBER/i.test(label) && !hostel.registration)
          hostel.registration = val;
        if (/(?:hostel\s*)?block(?:\s*name)?/i.test(label) && !hostel.block)
          hostel.block = val;
        if (/room\s*(?:no|number)?/i.test(label) && !hostel.roomNo)
          hostel.roomNo = val;
        if (/bed\s*type/i.test(label) && !hostel.bedType) hostel.bedType = val;
        if (/mess(?:\s*information)?/i.test(label) && !hostel.mess)
          hostel.mess = val;
      }
    });
    if (Object.keys(hostel).length) {
      profile.hostel = hostel;
    }
  }

  // 4. Parse general/personal tables (skip proctor and hostel sections to avoid collision)
  $("tr").each((_, row) => {
    if ($(row).closest("#collapseFour, #collapseFive").length) return;

    const rawValues = cells($, row).map((c) => clean($(c).text()));
    const values = rawValues.filter((c) => c && c !== ":" && c !== "-");
    for (let i = 0; i < values.length - 1; i++) {
      const label = values[i].replace(/[:.]/g, "").trim();
      const val = values[i + 1]?.replace(/^[:\-\s]+/, "").trim();
      if (!val || val === ":" || val === "-") continue;

      if (/^(?:student\s*)?name$/i.test(label) && !profile.name)
        profile.name = val;
      if (
        /^(?:register|registration|reg)\s*(?:number|no)$/i.test(label) &&
        !profile.registration
      )
        profile.registration = val;
      if (
        /^application\s*(?:number|no)$/i.test(label) &&
        !profile.applicationNumber
      )
        profile.applicationNumber = val;
      if (
        /(?:vtop\s*)?email(?:\s*id)?|student\s*email|official\s*email|college\s*email/i.test(
          label,
        ) &&
        !profile.email
      ) {
        if (/vitstudent\.ac\.in/i.test(val)) {
          profile.email = val;
        } else if (!profile.personalEmail) {
          profile.personalEmail = val;
        }
      } else if (/^email$/i.test(label)) {
        if (/vitstudent\.ac\.in/i.test(val) && !profile.email) {
          profile.email = val;
        } else if (!profile.personalEmail) {
          profile.personalEmail = val;
        }
      }
      if (
        /(?:date\s*of\s*birth|dob|birth\s*date)/i.test(label) &&
        !profile.dob
      )
        profile.dob = val;
      if (/^(?:gender|sex)$/i.test(label) && !profile.gender)
        profile.gender = val;
      if (
        /(?:program(?:me)?(?:\s*&|\s*and)?\s*branch|branch(?:\s*name)?|programme|program|degree)/i.test(
          label,
        ) &&
        !profile.branch
      )
        profile.branch = val;
      if (/^school(?:\s*name)?$/i.test(label) && !profile.school)
        profile.school = val;
      if (/^blood\s*group$/i.test(label) && !profile.bloodGroup)
        profile.bloodGroup = val;
      if (/^native\s*language$/i.test(label) && !profile.nativeLanguage)
        profile.nativeLanguage = val;
      if (/^native\s*state$/i.test(label) && !profile.nativeState)
        profile.nativeState = val;
      if (/^community$/i.test(label) && !profile.community)
        profile.community = val;
      if (/^religion$/i.test(label) && !profile.religion)
        profile.religion = val;
      if (/^caste$/i.test(label) && !profile.caste)
        profile.caste = val;
      if (/^nationality$/i.test(label) && !profile.nationality)
        profile.nationality = val;
      if (/^hosteller$/i.test(label) && !profile.hosteller)
        profile.hosteller = val;
      if (/^mobile\s*(?:number|no)$/i.test(label) && !profile.mobile)
        profile.mobile = val;
      if (
        /(?:admission\s*year|year\s*(?:of\s*)?admission|year\s*joined|batch)/i.test(
          label,
        ) &&
        !profile.yearJoined
      )
        profile.yearJoined = val;
      if (
        /^(?:campus|centre|center|study\s*campus)$/i.test(label) &&
        !profile.campus
      )
        profile.campus = val;
      if (
        /(?:current\s*)?cgpa|cumulative\s*grade/i.test(label) &&
        !profile.cgpa
      )
        profile.cgpa = val;
    }
  });

  // 5. Input fields check
  $("input[name],input[id]").each((_, el) => {
    const name = ($(el).attr("name") || $(el).attr("id") || "").toLowerCase();
    const val = ($(el).attr("value") || "").trim().replace(/^[:\-\s]+/, "");
    if (!val || val === ":" || val === "-") return;
    if (/(?:student)?name/i.test(name) && !profile.name) profile.name = val;
    if (
      /(?:regno|registernumber|registration)/i.test(name) &&
      !profile.registration
    )
      profile.registration = val;
    if (/applno|application/i.test(name) && !profile.applicationNumber)
      profile.applicationNumber = val;
    if (/(?:email|mail)/i.test(name)) {
      if (/vitstudent\.ac\.in/i.test(val) && !profile.email)
        profile.email = val;
      else if (!profile.personalEmail) profile.personalEmail = val;
    }
    if (/dob|birth/i.test(name) && !profile.dob) profile.dob = val;
    if (/gender/i.test(name) && !profile.gender) profile.gender = val;
    if (/branch|program/i.test(name) && !profile.branch) profile.branch = val;
    if (/campus/i.test(name) && !profile.campus) profile.campus = val;
    if (/cgpa/i.test(name) && !profile.cgpa) profile.cgpa = val;
  });

  if (!profile.campus) {
    const campusText = clean($(".navbar-text, #vtopHeader").text());
    const campusMatch = campusText.match(
      /\b(Chennai|Vellore|Bhopal|AP|Amaravati)\s*(?:Campus)?\b/i,
    );
    if (campusMatch) {
      const city =
        campusMatch[1].charAt(0).toUpperCase() +
        campusMatch[1].slice(1).toLowerCase();
      profile.campus = `${city} Campus`;
    }
  }

  if (!profile.cgpa) {
    const foundCgpa = parseCGPA(html);
    if (foundCgpa) {
      profile.cgpa = foundCgpa;
    }
  }

  if (!profile.creditsEarned) {
    const earnedMatch = clean($("body").text()).match(
      /\b(?:earned\s*credits?|credits?\s*earned|credits?\s*completed)\s*[:=-]?\s*(\d+(?:\.\d+)?)\b/i,
    );
    if (earnedMatch) {
      const num = parseFloat(earnedMatch[1]);
      if (!isNaN(num) && num >= 0 && num <= 300) {
        profile.creditsEarned = earnedMatch[1];
      }
    }
  }

  // 6. Final fallback for email: match any @vitstudent.ac.in in body text
  if (!profile.email) {
    const emailMatch = clean($("body").text()).match(
      /[a-zA-Z0-9._%+-]+@(?:[a-zA-Z0-9-]+\.)*vitstudent\.ac\.in/i,
    );
    if (emailMatch) profile.email = emailMatch[0];
  }

  return profile;
}

export function parseCGPA(html) {
  if (typeof html !== "string" || !html) return null;
  const $ = load(html);
  let found = null;

  // 1. Column header in table (e.g. <thead> with CGPA column header and <tbody> with value)
  $("table").each((_, table) => {
    if (found) return false;
    const allRows = $(table).find("tr");
    allRows.each((rowIndex, row) => {
      if (found) return false;
      const ths = $(row).children("th, td");
      ths.each((colIndex, cell) => {
        if (found) return false;
        const text = clean($(cell).text());
        if (
          /^(?:current\s*)?(?:cumulative\s*(?:grade\s*point\s*average|gpa)|cgpa)(?:\s*\([^)]*\))?$/i.test(
            text,
          )
        ) {
          for (let r = rowIndex + 1; r < allRows.length; r++) {
            const val = clean(
              allRows.eq(r).children("th, td").eq(colIndex).text(),
            );
            const num = parseFloat(val);
            if (!isNaN(num) && num >= 0 && num <= 10) {
              const m = val.match(/\d{1,2}(?:\.\d{1,2})?/);
              if (m) {
                found = m[0];
                return false;
              }
            }
          }
        }
      });
    });
  });

  if (found) return found;

  // 2. Check all table rows (adjacent cells, e.g. <td>CGPA</td><td>:</td><td>9.14</td>)
  $("tr").each((_, row) => {
    if (found) return false;
    const rowCells = cells($, row).map((c) => clean($(c).text()));
    const vals = rowCells.filter((c) => c && c !== ":" && c !== "-");
    for (let i = 0; i < vals.length - 1; i++) {
      const label = vals[i].trim();
      const val = vals[i + 1]?.trim();
      if (
        /^(?:current\s*)?(?:cumulative\s*(?:grade\s*point\s*average|gpa)|cgpa)(?:\s*\([^)]*\))?$/i.test(
          label,
        )
      ) {
        const num = parseFloat(val);
        if (!isNaN(num) && num >= 0 && num <= 10) {
          found = val.match(/\d{1,2}(?:\.\d{1,2})?/)?.[0] || val;
          return false;
        }
      }
    }
  });

  if (found) return found;

  // 3. Check list items (e.g. VTOP home screen CGPA and CREDIT Status list)
  $("li").each((_, li) => {
    if (found) return false;
    const itemText = clean($(li).text());
    if (
      /\b(?:current\s*)?(?:cumulative\s*(?:grade\s*point\s*average|gpa)|cgpa)\b/i.test(
        itemText,
      )
    ) {
      const match = itemText.match(
        /\b(?:current\s*)?(?:cumulative\s*(?:grade\s*point\s*average|gpa)|cgpa)(?:\s*\([^)]*\))?\s*[:=-]?\s*(\d{1,2}(?:\.\d{1,2})?)\b/i,
      );
      if (match) {
        const num = parseFloat(match[1]);
        if (!isNaN(num) && num >= 0 && num <= 10) {
          found = match[1];
          return false;
        }
      }
    }
  });

  if (found) return found;

  // 4. Check input fields or elements with id/name/class matching cgpa
  $(
    "#cgpaDisplay, #cgpa, input[name*='cgpa' i], [id*='cgpa' i], [class*='cgpa' i]",
  ).each((_, el) => {
    if (found) return false;
    const val = clean($(el).attr("value") || $(el).text());
    const match = val.match(/\b(\d{1,2}(?:\.\d{1,2})?)\b/);
    if (match) {
      const num = parseFloat(match[1]);
      if (!isNaN(num) && num >= 0 && num <= 10) {
        found = match[1];
        return false;
      }
    }
  });

  if (found) return found;

  // 5. Regex fallback on text content: match CGPA : 9.18, Cumulative Grade Point Average (CGPA) : 8.65, etc.
  const bodyText = clean($("body").text());
  const match = bodyText.match(
    /\b(?:current\s*)?(?:cumulative\s*(?:grade\s*point\s*average|gpa)|cgpa)(?:\s*\([^)]*\))?\s*[:=-]?\s*(\d{1,2}(?:\.\d{1,2})?)\b/i,
  );
  if (match) {
    const num = parseFloat(match[1]);
    if (!isNaN(num) && num >= 0 && num <= 10) {
      return match[1];
    }
  }

  return null;
}

export function parseCreditsAndCGPA(html) {
  if (typeof html !== "string" || !html)
    return { cgpa: null, creditsEarned: null, creditsRequired: null };
  const $ = load(html);
  const text = clean($("body").text());

  const cgpa = parseCGPA(html);

  let creditsEarned = null;
  const earnedMatch = text.match(
    /\b(?:total\s*(?:credits\s*)?earned|earned\s*credits?|credits?\s*earned|credits?\s*completed)\s*[:=-]?\s*(\d+(?:\.\d+)?)\b/i,
  );
  if (earnedMatch) {
    const num = parseFloat(earnedMatch[1]);
    if (!isNaN(num) && num >= 0 && num <= 300) {
      creditsEarned = earnedMatch[1];
    }
  }

  if (!creditsEarned) {
    $("tr, li, div").each((_, el) => {
      if (creditsEarned) return false;
      const t = clean($(el).text());
      const m = t.match(
        /\b(?:total\s*(?:credits\s*)?earned|earned\s*credits?|credits?\s*earned|credits?\s*completed)\s*[:=-]?\s*(\d+(?:\.\d+)?)\b/i,
      );
      if (m) {
        const num = parseFloat(m[1]);
        if (!isNaN(num) && num >= 0 && num <= 300) {
          creditsEarned = m[1];
          return false;
        }
      }
    });
  }

  let creditsRequired = null;
  const reqMatch = text.match(
    /\b(?:total\s*credits?\s*required|credits?\s*required)\s*[:=-]?\s*(\d+(?:\.\d+)?)\b/i,
  );
  if (reqMatch) {
    const num = parseFloat(reqMatch[1]);
    if (!isNaN(num) && num >= 0 && num <= 300) {
      creditsRequired = reqMatch[1];
    }
  }

  return { cgpa, creditsEarned, creditsRequired };
}
const clock = (n) =>
  `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;

// Expand table spans so course cells stay aligned with their start/end headers.
function matrix($, table) {
  const grid = [];
  rows(table).forEach((row, i) => {
    grid[i] ||= [];
    let col = 0;
    for (const cell of cells($, row)) {
      while (grid[i][col] !== undefined) col++;
      const text = clean($(cell).text());
      const height = Math.min(
        14,
        Math.max(1, Number($(cell).attr("rowspan")) || 1),
      );
      const width = Math.min(
        36,
        Math.max(1, Number($(cell).attr("colspan")) || 1),
      );
      for (let r = i; r < i + height; r++) {
        grid[r] ||= [];
        for (let c = col; c < col + width; c++) grid[r][c] = text;
      }
      col += width;
    }
  });
  return grid;
}
export function parseTimetable(html) {
  const $ = load(html);
  const metadata = new Map();
  $("#studentDetailsList table")
    .first()
    .each((_, table) => {
      const rs = rows($(table));
      const headers = cells($, rs[0]).map((c) =>
        clean($(c).text()).toLowerCase(),
      );
      const courseIdx = headers.findIndex(
        (h) => h === "course" || /course (title|name)/.test(h),
      );
      const facultyIdx = headers.findIndex((h) => h.includes("faculty"));
      for (const row of rs.slice(1)) {
        const values = cells($, row).map((c) => clean($(c).text()));
        const raw = values[courseIdx] || "";
        const code = values.join(" ").match(courseCode)?.[0];
        if (code)
          metadata.set(code, {
            title: raw
              .replace(courseCode, "")
              .replace(/^\s*-\s*/, "")
              .replace(/\s*\([^)]*\)\s*$/, "")
              .trim(),
            faculty: values[facultyIdx] || "",
          });
      }
    });
  let grid;
  for (const table of $("table").toArray()) {
    const candidate = matrix($, $(table));
    if (candidate.some((row) => dayName(row[0] || ""))) {
      grid = candidate;
      break;
    }
  }
  if (!grid)
    throw new AppError(
      "TIMETABLE_UNAVAILABLE",
      "VTOP did not return a weekly timetable.",
      502,
    );
  const times = { THEORY: { start: [], end: [] }, LAB: { start: [], end: [] } };
  let headerType;
  for (const row of grid) {
    const type = row[0]?.toUpperCase();
    if (type === "THEORY" || type === "LAB") headerType = type;
    const marker = row.findIndex((text) => /^(start|end)$/i.test(text));
    if (marker >= 0 && headerType && !dayName(row[0] || "")) {
      const key = row[marker].toLowerCase();
      // Rowspan expansion retains two label columns on both header rows.
      times[headerType][key] = row.slice(marker + 1);
    }
  }
  const sessions = [];
  let currentDay;
  let occupied = 0;
  let invalidTiming = false;
  for (const row of grid) {
    const day = dayName(row[0] || "");
    if (day) currentDay = day;
    else if (!/^LAB$/i.test(row[0] || "")) continue;
    if (!currentDay) continue;
    const typeIndex = row.findIndex((s) => /^(THEORY|LAB)$/i.test(s));
    if (typeIndex < 0) continue;
    const type = row[typeIndex].toUpperCase();
    for (let col = typeIndex + 1; col < row.length; col++) {
      const text = row[col];
      const code = text?.match(courseCode)?.[0];
      if (!code) continue;
      occupied++;
      const offset = col - typeIndex - 1;
      const start = clockMinutes(times[type].start[offset] || "");
      const end = clockMinutes(times[type].end[offset] || "");
      if (start === null || end === null || end <= start) {
        invalidTiming = true;
        continue;
      }
      const suffix = text
        .slice(text.indexOf(code) + code.length)
        .replace(/^-/, "")
        .split("-");
      const venue = suffix.length >= 3 ? suffix.slice(1, -1).join("-") : "";
      const meta = metadata.get(code);
      const item = {
        day: currentDay,
        code,
        title: meta?.title || code,
        faculty: meta?.faculty || "",
        type: type === "LAB" ? "Lab" : "Theory",
        slot: text.split("-")[0],
        venue,
        start: clock(start),
        end: clock(end),
        periods: 1,
      };
      if (
        !sessions.some(
          (s) =>
            s.day === item.day &&
            s.code === code &&
            s.type === item.type &&
            s.start === item.start,
        )
      )
        sessions.push(item);
    }
  }
  if (invalidTiming || (occupied && !sessions.length))
    throw new AppError(
      "TIMETABLE_UNAVAILABLE",
      "VTOP's timetable times could not be read.",
      502,
    );
  // Consecutive lab periods form one block on the daily screen.
  sessions.sort(
    (a, b) => a.day.localeCompare(b.day) || a.start.localeCompare(b.start),
  );
  const merged = [];
  for (const item of sessions) {
    const previous = merged.at(-1);
    const gap = previous
      ? clockMinutes(item.start) - clockMinutes(previous.end)
      : -1;
    if (
      previous &&
      item.day === previous.day &&
      item.type === "Lab" &&
      previous.type === "Lab" &&
      item.code === previous.code &&
      item.venue === previous.venue &&
      gap >= 0 &&
      gap <= 15
    ) {
      previous.end = item.end;
      previous.slot += `+${item.slot}`;
      previous.periods += item.periods;
    } else merged.push({ ...item });
  }
  return { available: true, classes: merged };
}
export function parseAttendanceDetailEndpoint(html) {
  if (typeof html !== "string" || !html) return null;
  const fnMatch =
    /function\s+callStudentAttendanceDetailDisplay\s*\([^)]*\)\s*\{([\s\S]{1,2000}?)\}/i.exec(
      html,
    );
  const body = fnMatch?.[1] || "";
  if (!body) return null;
  const varUrlMatch =
    /(?:var|let|const)\s+url\s*=\s*['"]([^'"]+)['"]/i.exec(body);
  const directCallMatch =
    /(?:ajaxCall|fetch|\$\.(?:post|ajax))\s*\(\s*(?:\{\s*url\s*:\s*)?['"]([^'"]+)['"]/i.exec(
      body,
    );
  const raw = (directCallMatch?.[1] || varUrlMatch?.[1] || "").trim();
  if (!raw) return null;
  return raw.replace(/^https?:\/\/[^/]+/i, "").replace(/^\/?vtop\//i, "").replace(/^\//, "").split("?")[0] || null;
}

function extractSlotTokenFromCells(rowText = []) {
  for (const cellText of rowText) {
    const m = /^[A-Z]{1,4}\d{6,}\s*-\s*([^-]+?)(?:\s*-\s*.*)?$/.exec(
      cellText,
    );
    if (m) return m[1].trim();
  }
  for (const cellText of rowText) {
    const slotMatch =
      /\b((?:T?[A-G]\d+(?:\+T?[A-G]\d+)*|L\d+(?:\+L\d+)*))\b/.exec(cellText);
    if (slotMatch) return slotMatch[1].trim();
  }
  return "";
}

export function parseODReferences(html) {
  const $ = load(html),
    found = new Map();
  $("[onclick*='processViewAttendanceDetail'], [href*='processViewAttendanceDetail']").each((_, el) => {
    const attr = $(el).attr("onclick") || $(el).attr("href") || "";
    const match =
      /processViewAttendanceDetail\(\s*['"]([^'"]{1,256})['"]\s*,\s*['"]([^'"]{1,120})['"]/i.exec(
        attr,
      );
    if (!match) return;
    const row = $(el).closest("tr");
    const rowText = cells($, row).map((c) => clean($(c).text()));
    const code = rowText.join(" ").match(courseCode)?.[0] || "";
    found.set(`${match[1]}:${match[2]}`, {
      classId: match[1],
      slot: match[2],
      code,
    });
  });
  $("[onclick*='callStudentAttendanceDetailDisplay'], [href*='callStudentAttendanceDetailDisplay']").each((_, el) => {
    const attr = $(el).attr("onclick") || $(el).attr("href") || "";
    const match =
      /callStudentAttendanceDetailDisplay\(\s*['"]([^'"]{1,64})['"]\s*,\s*['"]([^'"]{1,64})['"]\s*,\s*['"]([^'"]{1,160})['"]\s*,\s*['"]([^'"]{1,32})['"]/i.exec(
        attr,
      );
    if (!match) return;
    const row = $(el).closest("tr");
    const rowText = cells($, row).map((c) => clean($(c).text()));
    const code = rowText.join(" ").match(courseCode)?.[0] || "";
    const slot = extractSlotTokenFromCells(rowText);
    found.set(`${match[3]}:${match[4]}:${slot}`, {
      mode: "display",
      semesterSubId: match[1],
      registerNumber: match[2],
      courseId: match[3],
      courseType: match[4],
      slot,
      code,
    });
  });
  return [...found.values()];
}
export function parseAttendanceDetails(html) {
  const $ = load(html);
  let sawCourseSummary = false;
  let courseSummaryUnposted = false;
  for (const table of $("table").toArray()) {
    const rs = rows($(table));
    for (let i = 0; i < rs.length; i++) {
      const headers = cells($, rs[i]).map((c) =>
        clean($(c).text()).toLowerCase(),
      );
      if (
        headers.some(
          (h) =>
            h.includes("course detail") || h.includes("registered date"),
        )
      ) {
        sawCourseSummary = true;
        const sumStatusIdx = headers.findIndex((h) =>
          /(?:attendance )?status/.test(h),
        );
        if (sumStatusIdx >= 0) {
          for (const row of rs.slice(i + 1)) {
            const vals = cells($, row).map((c) => clean($(c).text()));
            const sumVal = vals[sumStatusIdx] || "";
            if (
              /^[-–—]+$/.test(sumVal) ||
              /present\s*:\s*0\b.*absent\s*:\s*0\b.*on\s*duty\s*:\s*0\b/i.test(
                sumVal,
              )
            ) {
              courseSummaryUnposted = true;
            }
          }
        }
        continue;
      }
      const statusIdx = headers.findIndex((h) =>
        /(?:attendance )?status/.test(h),
      );
      if (statusIdx < 0) continue;
      const dateIdx = headers.findIndex((h) => /\bdate\b/.test(h));
      const slotIdx = headers.findIndex((h) => /\bslot\b/.test(h));
      const timingIdx = headers.findIndex((h) => /timing|time/.test(h));
      const dayIdx = headers.findIndex((h) => /^day$/.test(h));
      const periodsIdx = headers.findIndex((h) =>
        /^(?:no\.? of )?(?:periods|hours)$/.test(h),
      );
      const remarksIdx = headers.findIndex((h) => /remark|reason/.test(h));

      let entries = 0,
        recorded = 0,
        hours = 0,
        missingTiming = false;
      const records = [];

      for (const row of rs.slice(i + 1)) {
        if ($(row).closest("tfoot").length) continue;
        const values = cells($, row).map((c) => clean($(c).text()));
        if (values.some((v) => /^(?:total|sub\s*total)\b/i.test(v))) continue;
        const status = values[statusIdx] || "";
        const date = dateIdx >= 0 ? values[dateIdx] || "" : "";
        const slot = slotIdx >= 0 ? values[slotIdx] || "" : "";
        const timing = timingIdx >= 0 ? values[timingIdx] || "" : "";
        const day = dayIdx >= 0 ? values[dayIdx] || "" : "";
        const remarks = remarksIdx >= 0 ? values[remarksIdx] || "" : "";

        const explicit = periodsIdx >= 0 ? values[periodsIdx] || "" : "";
        const times =
          timing.match(/\d{1,2}:\d{2}\s*(?:AM|PM)?/gi) || [];
        let sessionHours = null;
        if (/^\d+(?:\.\d+)?$/.test(explicit) && Number(explicit) > 0) {
          sessionHours = Number(explicit);
        } else if (times.length >= 2) {
          const start = clockMinutes(times[0]),
            end = clockMinutes(times.at(-1));
          let duration = start === null || end === null ? 0 : end - start;
          if (duration < 0 && !/AM|PM/i.test(times.join(" ")))
            duration += 720;
          if (duration > 0 && duration <= 480)
            sessionHours = Math.max(1, Math.round(duration / 50));
        }

        if (/^(?:on[ -]?duty|od)(?:\s*\([^)]*\))?$/i.test(status)) {
          entries++;
          recorded++;
          if (sessionHours !== null) hours += sessionHours;
          else missingTiming = true;
          records.push({
            date,
            slot,
            day,
            timing,
            status: "On Duty",
            kind: "od",
            rawStatus: status,
            hours: sessionHours ?? 1,
            ...(remarks ? { remarks } : {}),
          });
        } else if (/^(?:present|p)(?:\s*\([^)]*\))?$/i.test(status)) {
          recorded++;
          records.push({
            date,
            slot,
            day,
            timing,
            status: "Present",
            kind: "present",
            rawStatus: status,
            hours: sessionHours ?? 1,
            ...(remarks ? { remarks } : {}),
          });
        } else if (/^(?:absent|a)(?:\s*\([^)]*\))?$/i.test(status)) {
          recorded++;
          records.push({
            date,
            slot,
            day,
            timing,
            status: "Absent",
            kind: "absent",
            rawStatus: status,
            hours: sessionHours ?? 1,
            ...(remarks ? { remarks } : {}),
          });
        } else if (
          status &&
          values.length > statusIdx &&
          !/^(?:cancelled|canceled|not conducted|not marked|yet to be marked|yet to post\.?|medical\s*leave(?:\s*\([^)]*\))?|ml|holiday|no class|[-–—]+|n\/?a)$/i.test(
            status,
          )
        )
          throw new AppError(
            "OD_UNAVAILABLE",
            "VTOP returned an unrecognized attendance status.",
            502,
          );
      }
      if (
        !recorded &&
        !/no (?:attendance |class )?(?:records?|data)|no classes|no\s*record\(?s\)?\s*found|record\(?s\)?\s*not\s*found|data\s*not\s*found/i.test(
          `${$(table).text()} ${$("body").text() || ""}`,
        )
      )
        throw new AppError(
          "OD_UNAVAILABLE",
          "VTOP attendance details were empty or unrecognized.",
          502,
        );
      return {
        entries,
        recorded,
        hours: missingTiming ? null : hours,
        records,
      };
    }
  }
  const pageText = clean($("body").text() || $.root().text() || "");
  if (
    (sawCourseSummary && courseSummaryUnposted) ||
    /yet\s*to\s*(?:post|publish|upload|update|mark)|no\s*(?:attendance|class|detail)?\s*record\(?s\)?\s*found|record\(?s\)?\s*not\s*found|data\s*not\s*found|no\s*(?:attendance|class|records?|data)\s*(?:available|found|posted)|not\s*(?:marked|uploaded|published|updated)\s*yet|present\s*:\s*0\s+absent\s*:\s*0\s+on\s*duty\s*:\s*0/i.test(
      pageText,
    )
  ) {
    return { entries: 0, recorded: 0, hours: 0, records: [] };
  }
  throw new AppError(
    "OD_UNAVAILABLE",
    "VTOP did not return attendance detail statuses.",
    502,
  );
}
export function parseODDetails(html) {
  const { entries, recorded, hours } = parseAttendanceDetails(html);
  return { entries, recorded, hours };
}

const OD_MONTHS = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

function parseOdDateMs(value) {
  const text = clean(value || "");
  if (!text) return null;
  const word = /(\d{1,2})[-/\s]([A-Za-z]{3,9})[-/\s](\d{4})/.exec(text);
  if (word) {
    const m = OD_MONTHS[word[2].slice(0, 3).toLowerCase()];
    if (m !== undefined) return Date.UTC(Number(word[3]), m, Number(word[1]));
  }
  const dmy = /(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(text);
  if (dmy)
    return Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  return null;
}

export function parseStudentOdDetails(html) {
  if (typeof html !== "string" || !html) return [];
  const $ = load(html);
  for (const table of $("table").toArray()) {
    const rs = rows($(table));
    for (let i = 0; i < rs.length; i++) {
      const headers = cells($, rs[i]).map((c) =>
        clean($(c).text()).toLowerCase(),
      );
      const reasonIdx = headers.findIndex((h) => /\breason\b/.test(h));
      const dateIdx = headers.findIndex((h) => /\bdate\b/.test(h));
      let remarksIdx = headers.findIndex((h) => /remark/.test(h));
      if (remarksIdx < 0) {
        remarksIdx = headers.findIndex((h) =>
          /\b(?:event|description|purpose)\b/.test(h),
        );
      }
      if (dateIdx < 0 || (reasonIdx < 0 && remarksIdx < 0)) continue;
      const typeIdx = headers.findIndex((h) => /\btype\b/.test(h));
      const basisIdx = headers.findIndex((h) => /\bbasis\b/.test(h));
      const timeIdx = headers.findIndex((h) => /\btime\b/.test(h));

      const entries = [];
      for (const row of rs.slice(i + 1)) {
        const values = cells($, row).map((c) => clean($(c).text()));
        const dateRange = values[dateIdx] || "";
        const reason = values[reasonIdx] || "";
        const remarks = remarksIdx >= 0 ? values[remarksIdx] || "" : "";
        if (!dateRange && !reason && !remarks) continue;

        const dateTokens =
          dateRange.match(
            /\d{1,2}[-/\s][A-Za-z]{3,9}[-/\s]\d{4}|\d{1,2}[-/]\d{1,2}[-/]\d{4}|\d{4}-\d{2}-\d{2}/g,
          ) || [];
        const fromDate = dateTokens[0] || "";
        const toDate = dateTokens[1] || fromDate;
        const fromMs = parseOdDateMs(fromDate);
        const toMs = parseOdDateMs(toDate) ?? fromMs;

        const timeRange = timeIdx >= 0 ? values[timeIdx] || "" : "";
        const timeTokens =
          timeRange.match(/\d{1,2}:\d{2}(?:\s*(?:AM|PM))?/gi) || [];
        const startMinutes =
          timeTokens.length >= 1 ? clockMinutes(timeTokens[0]) : null;
        const endMinutes =
          timeTokens.length >= 2 ? clockMinutes(timeTokens.at(-1)) : null;

        entries.push({
          type: typeIdx >= 0 ? values[typeIdx] || "" : "On Duty",
          reason,
          basis: basisIdx >= 0 ? values[basisIdx] || "" : "",
          dateRange,
          fromDate,
          toDate,
          fromMs,
          toMs,
          timeRange: /^[-–—]+$/.test(timeRange) ? "" : timeRange,
          startMinutes,
          endMinutes,
          remarks: /^[-–—]+$/.test(remarks) ? "" : remarks,
        });
      }
      if (entries.length) return entries;
    }
  }
  return [];
}

export function matchOdReason(rec, odReasons = []) {
  if (!rec || !Array.isArray(odReasons) || !odReasons.length) return null;
  const recMs = parseOdDateMs(rec.date);
  if (recMs === null) return null;

  const dateMatches = odReasons.filter(
    (entry) =>
      entry.fromMs !== null &&
      recMs >= entry.fromMs &&
      recMs <= (entry.toMs ?? entry.fromMs),
  );
  if (!dateMatches.length) return null;

  const times =
    String(rec.timing || "").match(/\d{1,2}:\d{2}(?:\s*(?:AM|PM))?/gi) || [];
  const recStart = times.length >= 1 ? clockMinutes(times[0]) : null;
  const recEnd = times.length >= 2 ? clockMinutes(times.at(-1)) : recStart;

  let chosen = null;
  if (recStart !== null && recEnd !== null) {
    chosen =
      dateMatches.find(
        (entry) =>
          entry.startMinutes !== null &&
          entry.endMinutes !== null &&
          recStart < entry.endMinutes + 15 &&
          recEnd > entry.startMinutes - 15,
      ) || null;
  }
  if (!chosen) {
    chosen =
      dateMatches.find((entry) => entry.remarks || entry.reason) ||
      dateMatches[0];
  }
  if (!chosen || (!chosen.remarks && !chosen.reason)) return null;
  return {
    remarks: chosen.remarks || chosen.reason,
    reason: chosen.reason || "",
  };
}

// Navigation pages only. Never follow feedback submit/save/process actions.
export function feedbackPagePath(html) {
  const $ = load(html);
  for (const el of $("a,button[data-url]").toArray()) {
    const node = $(el);
    if (!/course feedback|student feedback/i.test(node.text())) continue;
    const raw = node.attr("data-url") || node.attr("href") || "";
    const path = raw.replace(/^\/vtop\//, "");
    if (
      /^(?:academics\/common|feedback)\/[a-zA-Z]*Feedback[a-zA-Z]*$/.test(
        path,
      ) &&
      !/save|submit|delete|process|post/i.test(path)
    )
      return path;
  }
  return null;
}
export function parseFeedbackStatus(
  html,
  semesterId,
  requestedSemester = false,
) {
  const $ = load(html);
  const text = clean($("body").text());
  if (
    /feedback (?:is )?(?:not (?:yet )?open|closed|not enabled|not available)/i.test(
      text,
    )
  )
    return { available: true, status: "not-open" };
  const selected = $(
    "select[name='semesterSubId'] option:selected,select#semesterSubId option:selected,input[name='semesterSubId']",
  ).first();
  const selectedId = selected.attr("value");
  if (
    (selectedId && selectedId !== semesterId) ||
    (!selectedId && !requestedSemester)
  )
    return { available: false, status: "unavailable" };
  const given = (value) =>
    /not\s*(?:yet\s*)?given|not\s*submitted|pending|yet to/i.test(value)
      ? "not-given"
      : /\bgiven\b|submitted|completed/i.test(value)
        ? "given"
        : "unknown";
  const statuses = [];
  $("table").each((_, table) => {
    for (const row of rows($(table))) {
      const value = cells($, row).map((c) => clean($(c).text()));
      const type = value[0]?.replace(/feed\s*back/gi, "feedback") || "";
      if (
        value.length < 3 ||
        !/^(?:curriculum|course) feedback status/i.test(type)
      )
        continue;
      statuses.push({
        type: /^curriculum/i.test(type) ? "Curriculum" : "Course",
        mid: given(value[1]),
        tee: given(value[2]),
      });
    }
  });
  if (statuses.length) {
    const values = statuses.flatMap((row) => [row.mid, row.tee]);
    return {
      available: true,
      semesterId,
      rows: statuses,
      status: values.includes("not-given")
        ? "pending"
        : values.includes("unknown")
          ? "unknown"
          : "submitted",
      submitted: values.filter((v) => v === "given").length,
      total: values.length,
    };
  }
  let submitted = 0,
    pending = 0,
    unknown = 0;
  $("table").each((_, table) => {
    const rs = rows($(table));
    const header = rs.findIndex(
      (r) => /status/i.test($(r).text()) && /course/i.test($(r).text()),
    );
    if (header < 0) return;
    const index = cells($, rs[header]).findIndex((c) =>
      /status/i.test($(c).text()),
    );
    for (const row of rs.slice(header + 1)) {
      const value = cells($, row).map((c) => clean($(c).text()));
      if (!courseCode.test(value.join(" "))) continue;
      const status = value[index] || "";
      if (
        /^(?:not submitted|pending|yet to submit|not completed)$/i.test(status)
      )
        pending++;
      else if (/^(?:submitted|completed|done)$/i.test(status)) submitted++;
      else unknown++;
    }
  });
  if (unknown || (!submitted && !pending))
    return { available: false, status: "unavailable" };
  return {
    available: true,
    status: pending ? "pending" : "submitted",
    submitted,
    total: submitted + pending,
  };
}

export function parseExamSchedule(html) {
  const $ = load(html),
    exams = [];
  let recognized = false;
  $("table").each((_, table) => {
    let indexes = null,
      examType = "";
    for (const row of rows($(table))) {
      const nodes = cells($, row),
        value = nodes.map((c) => clean($(c).text()));
      const headings = value.map((v) => v.toLowerCase());
      const date = headings.findIndex((v) => /date/.test(v));
      const time = headings.findIndex((v) => /time|timing/.test(v));
      if (date >= 0 && time >= 0) {
        recognized = true;
        indexes = {
          date,
          time,
          slot: headings.findIndex((v) => /slot/.test(v)),
          code: headings.findIndex((v) => /course.*code/.test(v)),
          title: headings.findIndex((v) => /course.*(?:title|name)/.test(v)),
          venue: headings.findIndex((v) => /venue/.test(v)),
          location: headings.findIndex((v) => /location|room/.test(v)),
          seat: headings.findIndex((v) => /seat.*(?:no|number)/.test(v)),
          type: headings.findIndex((v) => /exam.*type/.test(v)),
        };
        continue;
      }
      if (nodes.length === 1 && Number($(nodes[0]).attr("colspan")) > 1) {
        examType = value[0];
        continue;
      }
      if (!indexes || !value[indexes.date] || !/\d/.test(value[indexes.date]))
        continue;
      const get = (key) => value[indexes[key]] || "";
      exams.push({
        examType: get("type") || examType || "Exam",
        date: get("date"),
        time: get("time"),
        slot: get("slot"),
        code: get("code"),
        title: get("title"),
        venue: get("venue"),
        location: get("location"),
        seat: get("seat"),
      });
    }
  });
  if (
    !recognized &&
    !/no (?:exam |schedule |data |records)|not (?:found|published|released)|schedule.*not available/i.test(
      $("body").text(),
    )
  )
    throw new AppError(
      "EXAMS_UNAVAILABLE",
      "VTOP did not return a recognized exam schedule.",
      502,
    );
  return { available: true, items: exams };
}

function normalizeCredentialUrl(rawUrl) {
  const value = clean(rawUrl || "");
  if (!value || /^(?:javascript:|mailto:|#|-+|—)$/i.test(value)) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (
    /^[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(value) ||
    /^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:[/:?#].*)?$/.test(value)
  ) {
    return `https://${value}`;
  }
  return "";
}

export function parseStudentCredentials(html) {
  if (typeof html !== "string" || !html.trim()) {
    throw new AppError(
      "CREDENTIALS_UNAVAILABLE",
      "VTOP did not return student credentials.",
      502,
    );
  }
  const $ = load(html);
  const items = [];
  let recognized = false;
  const headingKey = (s) => clean(s).toLowerCase().replace(/[^a-z0-9]/g, "");

  $("table").each((_, table) => {
    let idx = null;
    for (const row of rows($(table))) {
      const nodes = cells($, row);
      const values = nodes.map((c) => clean($(c).text()));
      if (!values.length) continue;

      const headings = values.map(headingKey);
      const accountIdx = headings.findIndex(
        (h) =>
          /^(?:account|service|system|portal|platform|application|name|title|type)$/.test(
            h,
          ) || /account|portal|service/.test(h),
      );
      const userIdx = headings.findIndex(
        (h) =>
          /^(?:username|userid|loginid|login|user|email)$/.test(h) ||
          /username/.test(h),
      );
      const credIdx = headings.findIndex(
        (h) =>
          /^(?:defaultcredentials?|credentials?|defaultpassword|password|passcode|pin|secret)$/.test(
            h,
          ) || /credential|password/.test(h),
      );
      const urlIdx = headings.findIndex(
        (h) =>
          /^(?:url|link|website|portalurl|webaddress|site|address)$/.test(h) ||
          /\burl\b|website/.test(h),
      );

      if (accountIdx >= 0 && (userIdx >= 0 || credIdx >= 0)) {
        recognized = true;
        idx = { accountIdx, userIdx, credIdx, urlIdx };
        continue;
      }

      if (!idx) continue;
      const joined = values.join(" ");
      if (
        /no\s*(?:credentials?|records?|data)\s*(?:found|available)?|records?\s*not\s*found/i.test(
          joined,
        )
      ) {
        return;
      }

      const account = idx.accountIdx >= 0 ? values[idx.accountIdx] || "" : "";
      const username = idx.userIdx >= 0 ? values[idx.userIdx] || "" : "";
      const defaultCredential =
        idx.credIdx >= 0 ? values[idx.credIdx] || "" : "";
      let rawUrl = idx.urlIdx >= 0 ? values[idx.urlIdx] || "" : "";
      if (idx.urlIdx >= 0 && nodes[idx.urlIdx]) {
        const href = $(nodes[idx.urlIdx]).find("a[href]").first().attr("href");
        if (href && !/^javascript:|^#/i.test(href.trim())) {
          rawUrl = href.trim();
        }
      }
      const url = normalizeCredentialUrl(rawUrl);

      if (!account && !username && !defaultCredential) continue;
      items.push({
        account: account || "Account",
        username,
        defaultCredential,
        url,
      });
    }
  });

  if (
    !recognized &&
    !/no\s*(?:credentials?|records?|data)\s*(?:found|available)?/i.test(
      $("body").text(),
    )
  ) {
    throw new AppError(
      "CREDENTIALS_UNAVAILABLE",
      "VTOP did not return recognized credentials.",
      502,
    );
  }
  return { available: true, items };
}
