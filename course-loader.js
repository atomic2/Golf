// /Golf/course-loader.js
// Shared read/search/write layer for index.html, mapper.html, and hub.html

const GolfLoader = (() => {
  const SUPABASE_URL = "";      // Paste once if using Supabase
  const SUPABASE_ANON_KEY = ""; // Paste once if using Supabase
  const hasSb = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY && window.supabase);
  const sb = hasSb ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

  const CACHE_COURSES_KEY = "golf_loader_courses_v2";
  const CACHE_ADS_PREFIX = "golf_loader_ads_v1_";
  const LOCAL_COURSES_KEY = "golf_custom_courses";

  const DEFAULT_TEE_LABELS = ["T1", "T2", "T3", "T4"];

  let coursesCache = [];
  let loadedOnce = false;

  function slugify(str = "") {
    return String(str)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function normalizeHoleTees(rawHole = {}, fallbackYards = 350, teeNames = DEFAULT_TEE_LABELS) {
    const tees = {};

    if (Array.isArray(rawHole.tees)) {
      rawHole.tees.forEach((t, idx) => {
        if (!t || typeof t !== "object") return;
        const key = t.label || teeNames[idx] || `T${idx + 1}`;
        const num = Number(t.yards);
        if (!Number.isNaN(num) && num > 0) tees[key] = num;
      });
    } else if (rawHole.tees && typeof rawHole.tees === "object") {
      Object.entries(rawHole.tees).forEach(([k, v]) => {
        const num = Number(v);
        if (!Number.isNaN(num) && num > 0) tees[k] = num;
      });
    }

    if (Array.isArray(rawHole.teeYardages)) {
      rawHole.teeYardages.forEach((val, idx) => {
        const key = teeNames[idx] || `T${idx + 1}`;
        const num = Number(val);
        if (!Number.isNaN(num) && num > 0 && !(key in tees)) {
          tees[key] = num;
        }
      });
    }

    if (Object.keys(tees).length === 0) {
      const base = Number(rawHole.yards) || fallbackYards;
      tees["T1"] = base;
    }

    const firstKey = Object.keys(tees)[0];
    const primaryYards = Number(rawHole.yards) || tees[firstKey] || fallbackYards;

    return {
      ...rawHole,
      hole: Number(rawHole.hole) || 1,
      par: Number(rawHole.par) || 4,
      yards: primaryYards,
      hcp: rawHole.hcp ?? null,
      green: rawHole.green || null,
      tees
    };
  }

  function defaultHoles(count = 18, parSum = 72, teeNames = DEFAULT_TEE_LABELS) {
    const par = Math.round(parSum / count) || 4;
    return Array.from({ length: count }, (_, i) => {
      const base = par * 95;
      return normalizeHoleTees({ hole: i + 1, par, yards: base, hcp: i + 1 }, base, teeNames);
    });
  }

  function normalizeCourse(raw, fallbackId = "") {
    if (!raw || typeof raw !== "object") return null;
    const id = slugify(raw.id || raw.slug || fallbackId || raw.name);
    if (!id) return null;

    const teeNames = Array.isArray(raw.teeNames) && raw.teeNames.length
      ? raw.teeNames
      : DEFAULT_TEE_LABELS;

    const rawHoles = Array.isArray(raw.holes) && raw.holes.length
      ? raw.holes
      : defaultHoles(raw.holes_count || 18, raw.par || 72, teeNames);

    const holes = rawHoles.map((h, idx) =>
      normalizeHoleTees({ ...h, hole: h.hole || idx + 1 }, (h.par || 4) * 95, teeNames)
    );

    const availableTees = Array.from(
      new Set(holes.flatMap((h) => Object.keys(h.tees || {})))
    );

    return {
      id,
      name: raw.name || id,
      city: raw.city || "",
      tee: raw.tee || (raw.city ? `${raw.city} • Standard Tees` : "Standard Tees"),
      teeNames: availableTees.length ? availableTees : teeNames,
      center: raw.center || null,
      sponsor: raw.sponsor || null,
      holes
    };
  }

  function getHoleYardageForTee(holeObj, teeName) {
    if (!holeObj) return "--";
    if (teeName && holeObj.tees && typeof holeObj.tees[teeName] === "number") {
      return holeObj.tees[teeName];
    }
    return holeObj.yards ?? "--";
  }

  async function loadAllCourses(forceRefresh = false) {
    if (loadedOnce && !forceRefresh && coursesCache.length > 0) {
      return coursesCache;
    }

    const byId = new Map();

    // 1. Seed from local cache immediately for instant / offline load
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_COURSES_KEY) || "[]");
      cached.forEach((c) => {
        const norm = normalizeCourse(c);
        if (norm) byId.set(norm.id, norm);
      });
    } catch (_) {}

    // 2. Fetch remote hub/JSON source
    try {
      if (hasSb) {
        const { data, error } = await sb.from("courses").select("*").order("name");
        if (!error && Array.isArray(data)) {
          data.forEach((row) => {
            const norm = normalizeCourse(row);
            if (norm) byId.set(norm.id, norm);
          });
        }
      } else {
        const res = await fetch("./courses.json", { cache: "no-store" });
        if (res.ok) {
          const json = await res.json();
          if (Array.isArray(json)) {
            json.forEach((c) => {
              const norm = normalizeCourse(c);
              if (norm) byId.set(norm.id, norm);
            });
          } else if (json && typeof json.courses === "object") {
            Object.entries(json.courses).forEach(([key, c]) => {
              const norm = normalizeCourse(c, key);
              if (norm) byId.set(norm.id, norm);
            });
          }
        }
      }
    } catch (_) {}

    // 3. Merge mapper / locally saved courses (latest mapped data wins)
    try {
      const localCustom = JSON.parse(localStorage.getItem(LOCAL_COURSES_KEY) || "[]");
      localCustom.forEach((c) => {
        const norm = normalizeCourse(c);
        if (norm) byId.set(norm.id, norm);
      });
    } catch (_) {}

    coursesCache = Array.from(byId.values());
    loadedOnce = true;

    try {
      localStorage.setItem(CACHE_COURSES_KEY, JSON.stringify(coursesCache));
    } catch (_) {}

    return coursesCache;
  }

  function searchCourses(query = "") {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return coursesCache;
    return coursesCache.filter((c) => {
      const hay = `${c.name} ${c.city || ""} ${c.tee || ""} ${c.id}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }

  async function loadCourseAds(courseId) {
    const id = slugify(courseId);
    if (!id) return [];

    const cacheKey = `${CACHE_ADS_PREFIX}${id}`;
    let ads = [];

    try {
      if (hasSb) {
        const { data, error } = await sb
          .from("course_ads")
          .select("*")
          .eq("course_id", id)
          .eq("active", true)
          .order("created_at", { ascending: false });
        if (!error && Array.isArray(data)) ads = data;
      } else {
        ads = JSON.parse(localStorage.getItem(`demo_ads_${id}`) || "[]").filter((a) => a.active);
      }
      localStorage.setItem(cacheKey, JSON.stringify(ads));
    } catch (_) {
      try {
        ads = JSON.parse(localStorage.getItem(cacheKey) || "[]");
      } catch (__) {
        ads = [];
      }
    }

    // Preload banner images in background
    ads.forEach((ad) => {
      if (ad.media_type === "image" && ad.media_url) {
        const img = new Image();
        img.src = ad.media_url;
      }
    });

    return ads;
  }

  async function getCourseBundle(courseId) {
    const courses = await loadAllCourses();
    const id = slugify(courseId);
    const course = courses.find((c) => c.id === id) || null;
    const ads = course ? await loadCourseAds(course.id) : [];
    return { course, ads };
  }

  // Called by mapper.html when saving mapped holes/GPS pins for a course
  async function saveMappedCourse(courseObj) {
    const norm = normalizeCourse(courseObj);
    if (!norm) throw new Error("Course needs a valid name or ID.");

    const existing = JSON.parse(localStorage.getItem(LOCAL_COURSES_KEY) || "[]");
    const idx = existing.findIndex((c) => slugify(c.id) === norm.id);
    if (idx >= 0) existing[idx] = norm;
    else existing.push(norm);
    localStorage.setItem(LOCAL_COURSES_KEY, JSON.stringify(existing));

    loadedOnce = false;
    await loadAllCourses(true);

    if (hasSb) {
      await sb.from("courses").upsert({
        id: norm.id,
        name: norm.name,
        city: norm.city || null,
        holes: norm.holes,
        center: norm.center
      });
    }

    return norm;
  }

  return {
    slugify,
    normalizeCourse,
    getHoleYardageForTee,
    loadAllCourses,
    searchCourses,
    loadCourseAds,
    getCourseBundle,
    saveMappedCourse
  };
})();
return {
      slugify,
      normalizeCourse,
      getHoleYardageForTee,
      loadAllCourses,
      searchCourses,
      loadCourseAds,
      getCourseBundle,
      saveMappedCourse
    };
  })();

window.GolfLoader = GolfLoader;







