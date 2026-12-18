import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import crypto from 'node:crypto';

const root = process.cwd();
const out = path.join(root, 'dist');
const api = String(process.env.SERVICEUP_API_BASE || 'https://serviceup-shared-api.onrender.com').replace(/\/$/, '');
const exportFile = process.env.SERVICEUP_EXPORT_FILE;
const siteUrl = String(process.env.SITE_URL || 'https://asasresearch.org').replace(/\/$/, '');
const analyticsId = String(process.env.GA_MEASUREMENT_ID || 'G-6W62VX20HH').trim();
const menuSlug = String(process.env.SERVICEUP_MENU_SLUG || 'main').trim();
const legacyBase = '/legacy-reference-2026';
const types = ['page','article','story','assessment','case-study','resource','update','faq-item','glossary-term'];
let assetVersion = 'serviceup-live';
let serviceUpMenuItems = [];
let exportManifest = null;

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const attr = esc;
const mediaUrl = value => {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'object') return String(value.url || value.src || value.path || value.public_url || value.signed_url || '').trim();
  return '';
};
const mediaAlt = value => typeof value === 'object' && value ? String(value.alt || value.alt_text || value.title || '').trim() : '';
const cleanPath = value => {
  let raw = typeof value === 'object' && value ? (value.url || value.href || value.path || '') : value;
  if (!raw) return '';
  if (/^https?:/.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (parsed.origin !== siteUrl) return raw;
      raw = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch { return raw; }
  }
  if (/^(mailto:|tel:|#)/.test(raw)) return raw;
  const cleaned = String(raw).replace(/^\/+/, '').replace(/^serviceup\/?/, '').replace(/\.html(?=($|[?#]))/, '').replace(/\/index(?=($|[?#]))/, '/').replace(/\/+$/, '');
  return cleaned ? `/${cleaned}/` : '/';
};
const linkAttrs = value => {
  const href = cleanPath(value);
  const target = typeof value === 'object' && value?.target === '_blank' ? ' target="_blank" rel="noopener noreferrer"' : '';
  return `href="${attr(href)}"${target}`;
};
function rich(node) {
  if (!node) return '';
  if (typeof node === 'string') return esc(node);
  if (Array.isArray(node)) return node.map(rich).join('');
  const body = rich(node.content || []), a = node.attrs || {};
  switch (node.type) {
    case 'doc': return body;
    case 'text': {
      let text = esc(node.text || '');
      for (const mark of node.marks || []) {
        if (mark.type === 'bold') text = `<strong>${text}</strong>`;
        if (mark.type === 'italic') text = `<em>${text}</em>`;
        if (mark.type === 'underline') text = `<u>${text}</u>`;
        if (mark.type === 'link') text = `<a ${linkAttrs(mark.attrs?.href || '')}>${text}</a>`;
      }
      return text;
    }
    case 'paragraph': return `<p>${body}</p>`;
    case 'heading': return `<h${a.level || 2}>${body}</h${a.level || 2}>`;
    case 'bulletList': return `<ul>${body}</ul>`;
    case 'orderedList': return `<ol>${body}</ol>`;
    case 'listItem': return `<li>${body}</li>`;
    case 'blockquote': return `<blockquote>${body}</blockquote>`;
    case 'hardBreak': return '<br>';
    case 'horizontalRule': return '<hr>';
    case 'codeBlock': return `<pre><code>${body}</code></pre>`;
    default: return body;
  }
}
const divider = theme => `<div aria-hidden="true" class="section-divider ${theme === 'dark' ? 'dark' : theme === 'yellow' ? 'yellow' : 'light'}"></div>`;
const themeClass = theme => theme === 'dark' ? 'dark-section' : theme === 'yellow' ? 'yellow-section' : 'light-section';
const buttons = d => {
  const output = [];
  if (d.primary_label) output.push(`<a class="btn yellow" ${linkAttrs(d.primary_url)}>${esc(d.primary_label)}</a>`);
  if (d.secondary_label) output.push(`<a class="btn ghost" ${linkAttrs(d.secondary_url)}>${esc(d.secondary_label)}</a>`);
  return output.length ? `<div class="hero-actions">${output.join('')}</div>` : '';
};
function renderHero(d = {}) {
  const heroImage = mediaUrl(d.background_image);
  const background = heroImage ? ` style="--hero-image:url('${attr(heroImage)}')"` : '';
  const accent = String(d.heading_accent || '').trim();
  let heading = esc(d.heading || '');
  if (accent && d.accent_position !== 'hidden') heading = d.accent_position === 'before' ? `<span class="accent">${esc(accent)}</span> ${heading}` : `${heading} <span class="accent">${esc(accent)}</span>`;
  return `<section class="hero ${d.variant === 'homepage' ? 'hero-home' : ''} ${d.variant === 'yellow' ? 'hero-yellow' : ''}"${background}><div class="hero-shade"></div><div class="container hero-content reveal in-view">${d.eyebrow ? `<p class="eyebrow">${esc(d.eyebrow)}</p>` : ''}<h1>${heading}</h1>${d.summary ? `<p class="hero-copy">${esc(d.summary)}</p>` : ''}${buttons(d)}</div></section>`;
}
const card = item => `<a class="info-card reveal in-view" ${linkAttrs(item.url)}>${item.number ? `<span class="card-icon">${esc(item.number)}</span>` : ''}${item.eyebrow ? `<span class="tag">${esc(item.eyebrow)}</span>` : ''}<h3>${esc(item.title)}</h3><p>${esc(item.body)}</p>${item.label ? `<span class="text-link">${esc(item.label)}</span>` : ''}</a>`;
const dateValue = value => {
  const raw = value && typeof value === 'object' ? (value.utc || value.iso || value.value || value.date) : value;
  const time = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(time) ? time : 0;
};
const newestFirst = (a, b) => dateValue(b.published_at || b.data?.published_at || b.data?.publish_date) - dateValue(a.published_at || a.data?.published_at || a.data?.publish_date) || dateValue(b.created_at || b.data?.created_at) - dateValue(a.created_at || a.data?.created_at) || String(a.title || '').localeCompare(String(b.title || ''), undefined, {numeric:true,sensitivity:'base'});
const articleImages = {
  'articles-what-to-do-when-alienating-sibling-attacks':'pexels-nabilnaidu-37949614.jpg',
  'articles-common-mistakes-targeted-siblings-make':'pexels-traphitho-11179951.jpeg',
  'articles-17-things-alienator-hopes-you-never-figure-out':'pexels-anna-romanova-1406375-13749427.jpeg',
  'articles-coalition-around-alienator':'pexels-ozuks-19797160.jpg',
  'articles-community-around-alienated':'pexels-zero-21050936.jpeg',
  'articles-how-alienation-happens':'pexels-deklansor-67-105200005-9587176.jpeg',
  'articles-alienation-unmasked':'pexels-anna-romanova-1406375-13749427.jpeg',
  'articles-church-culture-narrative-vulnerability':'pexels-ozuks-19797160.jpg',
  'articles-personality-trait-cluster':'pexels-zero-21050936.jpeg',
  'articles-primary-drivers-of-alienation':'pexels-deklansor-67-105200005-9587176.jpeg',
  'articles-companion-pages':'pexels-anna-romanova-1406375-13749427.jpeg',
  'articles-psychological-factors':'pexels-ozuks-19797160.jpg',
  'articles-worst-case-asas-profile':'pexels-zero-21050936.jpeg',
  'articles-favorite-to-only-child-fantasies':'pexels-deklansor-67-105200005-9587176.jpeg'
};

let collections = new Map();
const entries = type => collections.get(type) || [];
const isAnnasStory = entry => {
  const slug = String(entry?.slug || '').toLowerCase();
  const title = String(entry?.title || '').toLowerCase();
  return ['remembering-anna-the-story-behind-asas','annas-legacy-the-story-behind-asas'].includes(slug)
    || (title.includes('anna') && title.includes('story behind asas'));
};
const annasStoryEntry = () => entries('story').find(isAnnasStory);
const annasStoryRoute = () => {
  const entry = annasStoryEntry();
  return entry ? entryPath(entry, 'story') : '';
};
const entryPath = (entry, type) => {
  const slug = entry.slug.replace(/^articles-/, '');
  if (type === 'page' && entry.slug === 'home') return '/';
  if (type === 'article') return `/articles/${slug}/`;
  // A story prefixed with "justice-for-anna-" intentionally belongs beneath
  // that section. Otherwise its ServiceUp slug controls the root-level URL.
  // This avoids silently forcing every Story into a hard-coded site section.
  if (type === 'story') return entry.slug.startsWith('justice-for-anna-')
    ? `/justice-for-anna/${entry.slug.replace(/^justice-for-anna-/, '')}/`
    : `/${entry.slug}/`;
  if (type === 'case-study') return `/case-studies/${entry.slug}/`;
  if (type === 'update') return `/updates/${entry.slug}/`;
  if (type === 'resource' && entry.data?.url) return cleanPath(entry.data.url);
  if (type === 'assessment' && entry.slug === 'assessment') return '/assessment/';
  return `/${entry.slug.replace(/^professionals-/, 'professionals/')}/`;
};
const summary = entry => entry.data?.summary || entry.data?.description || entry.data?.definition || entry.data?.answer || '';
function searchableText(value) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(searchableText).join(' ');
  if (typeof value === 'object') {
    return Object.entries(value)
      .filter(([key]) => !['legacy_html','canonical_url','source_path','url','href','image','hero_image','background_image'].includes(key))
      .map(([, child]) => searchableText(child))
      .join(' ');
  }
  return '';
}
const contentTypeLabel = type => ({page:'Page',article:'Insight',story:'Story',assessment:'Assessment','case-study':'Case study',resource:'Resource',update:'Update'}[type] || 'Page');
function collectionMarkup(type, layout, label = '') {
  let list = [...entries(type)];
  if (type === 'article' || type === 'story' || type === 'update') list.sort(newestFirst);
  if (layout === 'accordion') return list.map(entry => `<details class="faq"><summary>${esc(entry.title)}<span>+</span></summary><div>${rich(entry.data?.answer || entry.data?.body || entry.data?.description)}</div></details>`).join('');
  if (layout === 'glossary') return `<div class="glossary-list">${list.map(entry => `<article class="glossary-item"><h2>${esc(entry.title)}</h2>${rich(entry.data?.definition || entry.data?.description)}</article>`).join('')}</div>`;
  return `<div class="article-grid">${list.map(entry => {
    const d = entry.data || {};
    const image = mediaUrl(d.featured_image || d.featured_image_url || d.image || d.hero_image) || mediaUrl((d.panels?.panels || []).find(item => item.type === 'hero')?.data?.background_image) || (articleImages[entry.slug] ? `/assets/img/${articleImages[entry.slug]}` : '');
    const route = entryPath(entry, type);
    const showLink = type !== 'resource' || !route.startsWith('/') || !!resourceReview(entry);
    return `<article class="article-card reveal in-view">${image ? `<img loading="lazy" src="${attr(image)}" alt="${attr(d.featured_image_alt || entry.title)}">` : ''}<div>${type === 'article' ? `<p class="eyebrow">${esc(d.eyebrow || 'Insight')}</p>` : ''}<h2>${esc(entry.title)}</h2>${type === 'resource' ? rich(resourceSummary(entry)) : typeof summary(entry) === 'object' ? rich(summary(entry)) : `<p>${esc(summary(entry))}</p>`}${showLink ? `<a class="text-link" href="${attr(entryPath(entry, type))}">${esc(label || (type === 'article' ? 'Read article →' : 'Read more →'))}</a>` : ''}</div></article>`;
  }).join('')}</div>`;
}
function panel(item) {
  const d = item.data || {}, theme = themeClass(d.theme), head = `${d.eyebrow ? `<p class="eyebrow">${esc(d.eyebrow)}</p>` : ''}${d.heading ? `<h2>${esc(d.heading)}</h2>` : ''}`;
  const anchor = String(d.anchor_id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (item.type === 'hero') return renderHero(d);
  if (item.type === 'editorial_section') return `<section${anchor ? ` id="${attr(anchor)}"` : ''} class="section ${theme}"><div class="container ${d.side_heading ? 'prose-grid' : ''}"><article class="prose reveal in-view">${head}${rich(d.body)}</article>${d.side_heading ? `<aside class="side-card reveal in-view"><p class="eyebrow">${esc(d.side_eyebrow)}</p><h2>${esc(d.side_heading)}</h2>${rich(d.side_body)}${d.side_link_label ? `<a class="text-link" ${linkAttrs(d.side_link_url)}>${esc(d.side_link_label)}</a>` : ''}</aside>` : ''}</div></section>`;
  if (item.type === 'image_text') {
    const image = mediaUrl(d.image);
    return `<section class="section ${theme}"><div class="container split ${d.image_side === 'left' ? 'reverse' : ''}"><div class="reveal in-view">${head}${rich(d.body)}${d.button_label ? `<a class="text-link" ${linkAttrs(d.button_url)}>${esc(d.button_label)}</a>` : ''}</div>${image ? `<figure class="media-frame"><img loading="lazy" src="${attr(image)}" alt="${attr(d.image_alt || mediaAlt(d.image))}"></figure>` : ''}</div></section>`;
  }
  if (item.type === 'card_grid') return `<section class="section ${theme}"><div class="container"><div class="section-head reveal in-view">${head}${rich(d.intro)}</div><div class="card-grid three">${(d.cards || []).map(card).join('')}</div></div></section>`;
  if (item.type === 'feature_grid') return `<section class="section ${theme}"><div class="container"><div class="section-head reveal in-view">${head}${rich(d.intro)}</div><div class="story-grid">${(d.items || []).map((x, i) => `<article class="story-card ${i === 0 ? 'large ' : ''}reveal in-view">${x.image ? `<img loading="lazy" src="${attr(x.image)}" alt="${attr(x.image_alt)}">` : ''}<div>${x.eyebrow ? `<span class="tag">${esc(x.eyebrow)}</span>` : ''}<h3>${esc(x.title)}</h3><p>${esc(x.body)}</p><a ${linkAttrs(x.url)}>${esc(x.label || 'Read more →')}</a></div></article>`).join('')}</div></div></section>`;
  if (item.type === 'quote_cta') return `<section class="section ${theme} quote-section"><div class="container narrow reveal in-view">${head}<blockquote>${esc(d.quote)}</blockquote>${rich(d.body)}${d.button_label ? `<a class="btn yellow" ${linkAttrs(d.button_url)}>${esc(d.button_label)}</a>` : ''}</div></section>`;
  if (item.type === 'collection_grid') return `<section class="section ${theme}"><div class="container"><div class="section-head reveal in-view">${head}${rich(d.intro)}</div>${collectionMarkup(d.content_type, d.layout, d.link_label)}</div></section>`;
  if (item.type === 'contact_form') return `<section class="section ${theme}"><div class="container contact-grid"><div class="reveal in-view">${head}${rich(d.intro)}${rich(d.notice)}</div><form class="contact-form" name="${attr(d.form_name || 'contact')}" method="POST" data-netlify="true" action="${attr(cleanPath(d.success_url || '/thank-you-contact/'))}"><input type="hidden" name="form-name" value="${attr(d.form_name || 'contact')}">${(d.fields || []).map(field => `<label>${esc(field.label)}${field.type === 'textarea' ? `<textarea name="${attr(field.name)}" ${field.required ? 'required' : ''}></textarea>` : `<input type="${attr(field.type || 'text')}" name="${attr(field.name)}" ${field.required ? 'required' : ''}>`}</label>`).join('')}<button class="btn yellow" type="submit">${esc(d.button_label || 'Submit')}</button></form></div></section>`;
  if (item.type === 'assessment_tool') return `<section class="section ${theme}"><div class="container"><div class="section-head reveal in-view">${head}${rich(d.intro)}</div><div class="callout"><p>This interactive assessment is available online.</p><a class="btn yellow" href="/assessment-access/">${esc(d.access_button_label || 'Open assessment')}</a>${d.download_url ? ` <a class="button secondary" href="${attr(d.download_url)}">${esc(d.download_label || 'Download PDF')}</a>` : ''}</div></div></section>`;
  if (item.type === 'download') return `<section class="section ${theme}"><div class="container narrow reveal in-view">${head}${rich(d.body)}<a class="btn yellow" href="${attr(d.file || d.url)}">${esc(d.button_label || 'Download')}</a></div></section>`;
  return '';
}
function articleBody(d) {
  const body = d.body;
  const hasBody = body?.type === 'doc' && Array.isArray(body.content) && body.content.some(node => node.type !== 'paragraph' || (node.content?.length || 0) > 0);
  return hasBody ? body : (d.panels?.panels || []).find(item => item.type === 'editorial_section')?.data?.body;
}
function hasRichBody(body) {
  return body?.type === 'doc' && Array.isArray(body.content) && body.content.some(node =>
    node.type !== 'paragraph' || (Array.isArray(node.content) && node.content.some(child => String(child?.text || '').trim() || child?.type !== 'text'))
  );
}
function resolvedPanels(entry) {
  const d = entry.data || {};
  const source = Array.isArray(d.panels?.panels) ? d.panels.panels : [];
  const panels = structuredClone(source);
  const hero = panels.find(item => item.type === 'hero');
  const isAnnasLegacy = isAnnasStory(entry);
  if (hero) {
    hero.data = {...(hero.data || {}), heading:entry.title};
    if (String(d.eyebrow || '').trim()) hero.data.eyebrow = d.eyebrow;
    if (String(d.summary || '').trim()) hero.data.summary = d.summary;
    const canonicalHeroImage = mediaUrl(d.hero_image);
    // The homepage's approved hero photograph is a local design asset. The
    // imported top-level media field points at a different legacy image, so it
    // must not replace the intended homepage composition during a cache build.
    if (entry.slug === 'home') {
      hero.data.background_image = '/assets/img/homepage.jpeg';
      hero.data.background_alt = 'Two people standing together by the water at a seaside pier';
    } else if (canonicalHeroImage) hero.data.background_image = canonicalHeroImage;
    if (entry.slug !== 'home' && String(d.hero_alt || mediaAlt(d.hero_image) || '').trim()) hero.data.background_alt = d.hero_alt || mediaAlt(d.hero_image);
    // Anna's complete story lives in this same ServiceUp entry. Keep the
    // primary call-to-action on-page instead of linking to a nonexistent URL.
    if (isAnnasLegacy) {
      hero.data.primary_label = hero.data.primary_label || 'Read Anna\'s Story';
      hero.data.primary_url = '#annas-story';
    }
  }

  // Keep imported panels for layout, but make the canonical ServiceUp Body
  // authoritative as soon as an editor adds real content to that field.
  if (hasRichBody(d.body)) {
    const firstEditorial = panels.findIndex(item => item.type === 'editorial_section');
    const original = firstEditorial >= 0 ? panels[firstEditorial] : null;
    // The Story Body is the editor's canonical long-form content. The
    // editorial panel still supplies its layout and sidebar, but must never
    // replace the full story with its shorter introductory copy.
    const renderedBody = d.body;
    const canonical = {
      id:original?.id || `${entry.slug}-body`,
      type:'editorial_section',
      data:{...(original?.data || {}),heading:'',body:renderedBody,...(isAnnasLegacy ? {anchor_id:'annas-story'} : {})}
    };
    const insertionPoint = firstEditorial >= 0 ? firstEditorial : Math.min(hero ? panels.indexOf(hero) + 1 : 0, panels.length);
    const withoutEditorial = panels.filter(item => item.type !== 'editorial_section');
    const editorialBefore = panels.slice(0, insertionPoint).filter(item => item.type !== 'editorial_section').length;
    withoutEditorial.splice(editorialBefore, 0, canonical);
    return withoutEditorial;
  }
  if (isAnnasLegacy) {
    const editorial = panels.find(item => item.type === 'editorial_section');
    if (editorial) editorial.data = {...(editorial.data || {}),anchor_id:'annas-story'};
  }
  return panels;
}
function renderArticle(entry) {
  const d = entry.data || {};
  const panelHero = (d.panels?.panels || []).find(item => item.type === 'hero')?.data || {};
  const hero = renderHero({eyebrow:d.eyebrow || 'Insight',heading:entry.title,summary:d.summary || '',background_image:mediaUrl(d.hero_image) || mediaUrl(panelHero.background_image),variant:'standard'});
  const callout = d.callout_heading ? `<aside class="side-card reveal in-view">${d.callout_eyebrow ? `<p class="eyebrow">${esc(d.callout_eyebrow)}</p>` : ''}<h2>${esc(d.callout_heading)}</h2>${rich(d.callout_body)}${d.callout_link_label ? `<a class="text-link" ${linkAttrs(d.callout_link_url)}>${esc(d.callout_link_label)}</a>` : ''}</aside>` : '';
  return `${hero}${divider('light')}<section class="section light-section"><div class="container ${callout ? 'prose-grid' : ''}"><article class="prose reveal in-view">${rich(articleBody(d))}</article>${callout}</div></section>`;
}
function renderAssessment(entry) {
  const d = entry.data || {}, questions = d.questions || [], four = entry.slug === 'ciem-16';
  return `${renderHero({eyebrow:d.eyebrow || 'Educational assessment',heading:entry.title,summary:d.summary || d.intro || '',background_image:d.hero_image || ''})}${divider('light')}<section class="section light-section"><div class="container"><form class="assessment-form" data-serviceup-assessment>${questions.map((q, index) => `<fieldset class="assessment-section"><legend>${esc(q.category || `Question ${index + 1}`)}</legend><div class="assessment-question"><p><strong>${esc(q.prompt)}</strong></p><div class="rating-options ${four ? 'four' : ''}">${Array.from({length:four ? 4 : 5}, (_, value) => `<label><input required type="radio" name="q${index}" value="${value}"><span>${value}</span><small>${four ? ['Not present','Mild','Moderate','Severe'][value] : ['Never','Rarely','Sometimes','Often','Very Often'][value]}</small></label>`).join('')}</div></div></fieldset>`).join('')}<div class="assessment-actions"><button class="button primary" type="submit">Calculate score</button><button class="button secondary" type="reset">Reset</button></div><div class="assessment-results" hidden><p class="eyebrow">Educational score</p><div class="overall-score"><strong>Total</strong><span data-total>0</span><small>/ ${questions.length * (four ? 3 : 4)}</small></div><p>This score is educational and is not a clinical or legal diagnosis.</p></div></form></div></section>`;
}
const fallbackNav = [
  {label:'Start Here',url:'/start-here/'},
  {label:'Understand',url:'/about/',children:[
    {label:'About ASAS',url:'/about/'},{label:'Patterns & Tactics',url:'/patterns/'},
    {label:'Case Studies',url:'/case-studies/'},{label:'Glossary',url:'/glossary/'},
    {label:'FAQ',url:'/faq/'},{label:'Acknowledgments',url:'/acknowledgments/'}
  ]},
  {label:'Resources',url:'/resources/',children:[
    {label:'Resources & Tools',url:'/resources/'},{label:'ASAS Assessment',url:'/assessment/'},
    {label:'CIEM-16',url:'/ciem-16/'},{label:'For Families',url:'/families/'},
    {label:'For Legal Professionals',url:'/professionals/legal/'},
    {label:'For Hospice & Medical',url:'/professionals/hospice/'},{label:'Updates',url:'/updates/'}
  ]},
  {label:'Insights',url:'/articles/'},
  {label:'Justice for Anna',url:'/justice-for-anna/'},
  {label:'Contact',url:'/contact/',cta:true}
];
const navKey = value => cleanPath(value).replace(/\/$/, '') || '/';
function resolvedNav() {
  if (!serviceUpMenuItems.length) return addStoriesToNav(fallbackNav);

  // ServiceUp is the source of truth. The ASAS-specific dropdowns are only a
  // presentation layer: known leaf destinations are placed in their existing
  // dropdown, while new destinations become top-level links. This means a
  // changed URL, added/removed item, label edit, or reorder is not lost merely
  // because it no longer matches the legacy hard-coded navigation.
  const groupForPath = new Map();
  for (const item of fallbackNav) {
    for (const child of item.children || []) groupForPath.set(navKey(child.url), item.label);
  }

  const groups = new Map();
  const output = [];
  for (const source of serviceUpMenuItems) {
    const item = {
      label:source.label,
      url:source.url,
      target:source.target || '_self',
      cta:navKey(source.url) === navKey('/contact/')
    };
    const groupLabel = groupForPath.get(navKey(source.url));
    if (!groupLabel) {
      output.push(item);
      continue;
    }
    let group = groups.get(groupLabel);
    if (!group) {
      const fallbackGroup = fallbackNav.find(candidate => candidate.label === groupLabel);
      group = {label:groupLabel,url:fallbackGroup?.url || item.url,children:[]};
      groups.set(groupLabel, group);
      output.push(group);
    }
    group.children.push(item);
  }
  return addStoriesToNav(output);
}
function addStoriesToNav(items) {
  const output = structuredClone(items);
  const legacyIndex = output.findIndex(item => ['/justice-for-anna','/annas-legacy-the-story-behind-asas'].includes(navKey(item.url)));
  const canonicalStoryUrl = annasStoryRoute();
  if (legacyIndex >= 0) {
    const legacy = output[legacyIndex];
    output[legacyIndex] = {
      ...legacy,
      ...(canonicalStoryUrl ? {url:canonicalStoryUrl} : {}),
      children:[
        {label:legacy.label || "Anna's Legacy",url:canonicalStoryUrl || legacy.url,target:legacy.target || '_self'},
        {label:'All Stories',url:'/stories/',target:'_self'}
      ]
    };
  } else {
    output.push({label:'Stories',url:'/stories/',target:'_self'});
  }
  return output;
}
const anchor = (item, className = '') => `<a${className ? ` class="${className}"` : ''} ${linkAttrs({url:item.url,target:item.target})}>${esc(item.label)}</a>`;
function renderNavigation() {
  const items = resolvedNav();
  const desktop = items.map(item => {
    if (!item.children?.length) return anchor(item, item.cta ? 'nav-cta' : '');
    return `<div class="nav-drop"><button aria-expanded="false">${esc(item.label)} <span aria-hidden="true" class="nav-chevron"></span></button><div class="drop-menu">${item.children.map(child => anchor(child)).join('')}</div></div>`;
  }).join('');
  const mobileItems = [{label:'Home',url:'/'}, ...items.flatMap(item => item.children?.length ? [item, ...item.children] : [item])];
  const mobile = mobileItems.map(item => anchor(item, 'mobile-menu-link')).join('');
  const desktopSearch = `<div class="nav-search" data-nav-search><button class="search-toggle" type="button" aria-label="Search ASAS" aria-expanded="false" data-search-toggle><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"></circle><path d="m16 16 4 4"></path></svg></button><form action="/search/" class="nav-search-form" role="search"><label class="sr-only" for="desktop-site-search">Search the ASAS website</label><input id="desktop-site-search" name="q" type="search" placeholder="Search the site…" autocomplete="off"><button type="submit">Search</button></form></div>`;
  const mobileSearch = `<form action="/search/" class="mobile-site-search" role="search"><label for="mobile-site-search">Search ASAS</label><div><input id="mobile-site-search" name="q" type="search" placeholder="What are you looking for?" autocomplete="off"><button type="submit" aria-label="Submit search">Search</button></div></form>`;
  return `<header class="site-header" data-header><div class="nav-shell"><a aria-label="ASAS home" class="brand" href="/"><span aria-hidden="true" class="brand-mark">A</span><span><strong>ASAS</strong><small>Adult Sibling Alienation Syndrome</small></span></a><nav aria-label="Primary navigation" class="desktop-nav">${desktop}${desktopSearch}</nav><button aria-controls="mobile-menu" aria-expanded="false" aria-label="Open menu" class="menu-toggle" data-menu-toggle><span></span><span></span><span></span></button></div></header><div aria-hidden="true" class="mobile-menu" data-mobile-menu id="mobile-menu"><div class="mobile-menu-inner">${mobileSearch}${mobile}</div></div>`;
}
const footer = `<footer class="site-footer"><div class="footer-grid"><div><div class="brand footer-brand"><span class="brand-mark">A</span><span><strong>ASAS</strong><small>Clarity in difficult family systems</small></span></div><p>Educational information about adult sibling alienation, vulnerable-parent safeguards, family systems and professional awareness.</p></div><div><h2>Explore</h2><a href="/">Home</a><a href="/start-here/">Start Here</a><a href="/resources/">Resources</a><a href="/articles/">Insights</a><a href="/stories/">Stories</a></div><div><h2>Connect</h2><a href="/contact/">Contact</a><a href="/share-your-story/">Share Your Story</a><a href="/updates/">Updates</a></div><div><h2>Important</h2><a href="/disclaimer/">Disclaimer</a><a href="/privacy/">Privacy</a><a href="/terms/">Terms</a></div></div><div class="footer-bottom"><span>© 2026 ASAS. Educational resource only.</span><span>Powered by ServiceUp.</span></div></footer>`;
const analyticsTag = analyticsId ? `<script async src="https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(analyticsId)}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${analyticsId}');</script>` : '';
function documentHtml(entry, type, body, route) {
  const d = entry.data || {}, title = d.seo_title || `${entry.title} | ASAS`, description = d.seo_description || d.summary || '', canonical = d.canonical_url || `${siteUrl}${route}`;
  const schema = { '@context':'https://schema.org', '@type': type === 'article' ? 'Article' : 'WebPage', headline:entry.title, name:entry.title, description, url:canonical, inLanguage:'en-US' };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${attr(description)}"><link rel="canonical" href="${attr(canonical)}"><meta property="og:title" content="${attr(title)}"><meta property="og:description" content="${attr(description)}"><meta property="og:url" content="${attr(canonical)}"><meta property="og:type" content="${type === 'article' ? 'article' : 'website'}"><meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#f2c94c"><link rel="stylesheet" href="/assets/css/site.css?v=${assetVersion}"><script type="application/ld+json">${JSON.stringify(schema).replace(/</g, '\\u003c')}</script>${analyticsTag}</head><body><a class="skip-link" href="#main-content">Skip to content</a>${renderNavigation()}<main id="main-content">${body}</main>${footer}<script defer src="/assets/js/site.js?v=${assetVersion}"></script>${type === 'assessment' ? `<script defer src="/assets/js/serviceup-static.js?v=${assetVersion}"></script>` : ''}</body></html>`;
}

async function loadMenu() {
  const candidates = [...new Set([menuSlug, 'main', 'main-navigation', 'main-menu', 'primary-navigation', 'primary', 'header'])].filter(Boolean);
  if (exportManifest) {
    const menu = (exportManifest.menus || []).find(item => candidates.includes(item.slug));
    serviceUpMenuItems = Array.isArray(menu?.config?.items) ? menu.config.items : (Array.isArray(menu?.items) ? menu.items : []);
    if (serviceUpMenuItems.length) console.log(`Using exported ServiceUp menu ${menu.slug} (${serviceUpMenuItems.length} items)`);
    else console.warn(`No populated ServiceUp menu found in export; using built-in ASAS navigation.`);
    return;
  }
  for (const slug of candidates) {
    const response = await fetch(`${api}/api/public/menu/${encodeURIComponent(slug)}`, {headers:{Accept:'application/json',Origin:siteUrl}});
    if (response.status === 404) continue;
    if (!response.ok) throw new Error(`ServiceUp menu ${slug} request failed: ${response.status}`);
    const value = await response.json();
    serviceUpMenuItems = Array.isArray(value?.items) ? value.items : [];
    if (serviceUpMenuItems.length) {
      console.log(`Using ServiceUp menu ${slug} (${serviceUpMenuItems.length} items)`);
      return;
    }
  }
  console.warn(`No populated ServiceUp menu found; using built-in ASAS navigation. Set SERVICEUP_MENU_SLUG in Netlify if the menu uses another slug.`);
}

async function loadContent() {
  if (exportFile) {
    exportManifest = JSON.parse(await fs.readFile(path.resolve(exportFile), 'utf8'));
    for (const type of types) collections.set(type, publishedEntries((exportManifest.entries || []).filter(entry => entry.content_type_slug === type), type));
    return;
  }
  await Promise.all(types.map(async type => {
    const response = await fetch(`${api}/api/content/${encodeURIComponent(type)}`, {headers:{Accept:'application/json',Origin:siteUrl}});
    if (!response.ok) throw new Error(`ServiceUp ${type} request failed: ${response.status}`);
    const value = await response.json();
    collections.set(type, publishedEntries(Array.isArray(value) ? value : value.data || value.entries || [], type));
  }));
}
async function copyDir(source, destination, filter = () => true) {
  await fs.mkdir(destination, {recursive:true});
  for (const item of await fs.readdir(source, {withFileTypes:true})) {
    if (!filter(item, source)) continue;
    const from = path.join(source, item.name), to = path.join(destination, item.name);
    if (item.isDirectory()) await copyDir(from, to, filter); else await fs.copyFile(from, to);
  }
}
const safeLocalRoute = route => /^\/(?:[a-z0-9_-]+(?:\.[a-z0-9_-]+)*(?:\/[a-z0-9_-]+(?:\.[a-z0-9_-]+)*)*\/?)?$/i.test(route);

function publishedEntries(records, type) {
  return records.filter(entry => {
    if (entry.status !== 'published') return false;
    if (typeof entry.slug === 'string' && /^[a-z0-9_-]+$/i.test(entry.slug)) {
      const route = entryPath(entry, type);
      if (safeLocalRoute(route) || (type === 'resource' && /^(?:https?:\/\/|mailto:|tel:|#)\S+$/i.test(route))) return true;
    }
    console.warn(`Skipping malformed ServiceUp route: ${JSON.stringify({type, id:entry.id})}`);
    return false;
  });
}
async function writeRoute(route, html) {
  if (!safeLocalRoute(route)) throw new Error('Refusing to write an invalid site route');
  const directory = route === '/' ? out : path.join(out, route.replace(/^\//, '').replace(/\/$/, ''));
  await fs.mkdir(directory, {recursive:true});
  await fs.writeFile(path.join(directory, 'index.html'), html);
}
const redirectPath = value => {
  const pathValue = cleanPath(value);
  return safeLocalRoute(pathValue) ? pathValue : '';
};
function entryRedirects(entry, type, canonicalRoute) {
  const redirects = [];
  const configured = entry.data?.redirect_from ?? entry.data?.redirects_from ?? [];
  const values = Array.isArray(configured) ? configured : String(configured || '').split(/[\n,]+/);
  for (const value of values) {
    const from = redirectPath(value);
    if (from && from !== canonicalRoute) redirects.push([from, canonicalRoute]);
  }

  // Backward compatibility for Stories that were previously forced beneath
  // /justice-for-anna/, before their ServiceUp slug became authoritative.
  if (type === 'story' && !entry.slug.startsWith('justice-for-anna-')) {
    redirects.push([`/justice-for-anna/${entry.slug}/`, canonicalRoute]);
  }
  return redirects;
}
async function backupLegacy() {
  const destination = path.join(out, legacyBase.slice(1));
  const excluded = new Set(['.git','dist','scripts','netlify.toml','package.json','package-lock.json','serviceup']);
  await copyDir(root, destination, item => !excluded.has(item.name) && item.name !== 'assets');
  for (const file of await walkHtml(destination)) {
    let html = await fs.readFile(file, 'utf8');
    if (/<meta\b[^>]*name=["']robots["'][^>]*>/i.test(html)) html = html.replace(/<meta\b[^>]*name=["']robots["'][^>]*>/i, '<meta name="robots" content="noindex,nofollow,noarchive">');
    else html = html.replace(/<head([^>]*)>/i, '<head$1><meta name="robots" content="noindex,nofollow,noarchive">');
    html = html.replace(/<a([^>]+href=")\/(?!\/|assets\/)/g, `<a$1${legacyBase}/`);
    await fs.writeFile(file, html);
  }
}
async function walkHtml(directory) {
  const output = [];
  for (const item of await fs.readdir(directory, {withFileTypes:true})) {
    const full = path.join(directory, item.name);
    if (item.isDirectory()) output.push(...await walkHtml(full)); else if (item.name.endsWith('.html')) output.push(full);
  }
  return output;
}
const assessmentPages = new Map([
  ['/assessment/', ['assessment.html', 'ASAS 40-Item Assessment']],
  ['/assessment-access/', ['assessment-access.html', 'ASAS 40-Item Assessment & Interpretation']],
  ['/ciem-16/', ['ciem-16.html', 'CIEM-16 Assessment']]
]);
const resourceReviews = new Map();
const resourceSummary = entry => entry.data?.summary || entry.data?.description || '';
const reviewText = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
function resourceReview(entry) {
  const d = entry.data || {};
  const summaries = [d.summary, d.description].map(value => reviewText(rich(value)));
  const panels = (d.panels?.panels || []).filter(item => item.type === 'editorial_section');
  const candidates = [d.body, d.review, ...panels.map(item => item.data?.body)];
  for (const value of candidates) {
    const html = rich(value);
    const content = reviewText(html);
    if (content && !summaries.includes(content)) return html;
  }
  const recovered = resourceReviews.get(reviewKey(entry.title))?.body || '';
  return summaries.includes(reviewText(recovered)) ? '' : recovered;
}
const reviewKey = title => String(title || '').toLowerCase().replace(/&amp;/g, 'and').replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');

function legacyMain(html, file) {
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  if (!main) throw new Error(`Missing main content in ${file}`);
  return main.replace(/href="(\/[^"#]*?)\.html(#[^"]*)?"/g, (_, route, hash) => `href="${cleanPath(route)}${hash || ''}"`);
}

async function loadResourceReviews() {
  const main = legacyMain(await fs.readFile(path.join(root, 'resources.html'), 'utf8'), 'resources.html');
  const article = main.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] || '';
  for (const [, title, body] of article.matchAll(/<h3>\**\d+\.\s*(.*?)<\/h3>([\s\S]*?)(?=<h[23]>|$)/g)) {
    resourceReviews.set(reviewKey(title), { title, body });
  }
  if (!resourceReviews.size) throw new Error('No original ASAS resource reviews found');
}

function recoveredReviews(used) {
  const reviews = [...resourceReviews].filter(([key]) => !used.has(key));
  if (!reviews.length) return '';
  return `<section id="reference-reviews" class="section light-section"><div class="container prose"><h2>Books and research reference notes</h2>${reviews.map(([, review]) => `<details class="faq"><summary>${review.title}</summary><div>${review.body}</div></details>`).join('')}</div></section>`;
}

async function main() {
  await fs.rm(out, {recursive:true,force:true});
  await fs.mkdir(out, {recursive:true});
  const assetHash = crypto.createHash('sha256');
  for (const file of ['assets/css/site.css','assets/js/site.js','assets/js/serviceup-static.js']) assetHash.update(await fs.readFile(path.join(root, file)));
  assetVersion = assetHash.digest('hex').slice(0, 12);
  await loadContent();
  await loadMenu();
  await copyDir(path.join(root, 'assets'), path.join(out, 'assets'));
  await backupLegacy();
  await loadResourceReviews();
  const generated = [];
  const redirects = [];
  const usedReviews = new Set();
  for (const entry of entries('resource')) {
    const key = reviewKey(entry.title);
    if (resourceReviews.has(key) && entryPath(entry, 'resource').startsWith('/')) usedReviews.add(key);
  }
  for (const type of ['page','article','story','assessment','case-study','resource','update']) {
    for (const entry of entries(type)) {
      const d = entry.data || {}, panels = resolvedPanels(entry);
      const route = entryPath(entry, type);
      if (/^(https?:|mailto:|tel:|#)/.test(route)) continue;
      if (assessmentPages.has(route)) continue;
      if (route === '/resources/') {
        const isTools = item => (item.data?.cards || []).some(card => ['/assessment/','/ciem-16/'].includes(cleanPath(card.url)));
        const tools = panels.filter(isTools);
        const content = panels.filter(item => !isTools(item));
        const body = content.map(panel).join('') + recoveredReviews(usedReviews) + tools.map(panel).join('');
        await writeRoute(route, documentHtml(entry, type, body, route));
        generated.push(route);
        redirects.push(...entryRedirects(entry, type, route));
        continue;
      }
      if (type === 'resource') {
        const detail = resourceReview(entry) || '<p>A full review has not been added yet. <a href="/resources/">Browse Resources &amp; Tools</a>.</p>';
        const hero = panels.find(item => item.type === 'hero');
        const body = (hero ? panel(hero) : renderHero({heading:entry.title})) + `<section class="section light-section"><article class="container prose">${detail}</article></section>`;
        await writeRoute(route, documentHtml(entry, type, body, route));
        generated.push(route);
        redirects.push(...entryRedirects(entry, type, route));
        continue;
      }
      const body = type === 'article' ? renderArticle(entry) : type === 'assessment' && d.questions?.length ? renderAssessment(entry) : (panels.map((item, index) => `${index ? divider(item.data?.theme) : ''}${panel(item)}`).join('') || `<section class="section light-section"><div class="container prose"><h1>${esc(entry.title)}</h1>${rich(d.body)}</div></section>`);
      await writeRoute(route, documentHtml(entry, type, body, route));
      generated.push(route);
      redirects.push(...entryRedirects(entry, type, route));
    }
  }
  for (const [route, [file, title]] of assessmentPages) {
    const entry = ['assessment','page'].flatMap(entries).find(item => `/${item.slug}/` === route) || {title};
    let body = legacyMain(await fs.readFile(path.join(root, file), 'utf8'), file);
    if (route === '/assessment-access/') {
      body = body.replace('<div aria-live="polite" class="assessment-results"', '<p><a class="text-link" href="#interpretation-key">Interpretation Key →</a></p><div aria-live="polite" class="assessment-results"');
      body += '<section id="interpretation-key" class="section light-section"><article class="container prose"><h2>ASAS 40 Interpretation Key</h2><ul><li>0–20: Minimal Indicators</li><li>21–60: Mild Indicators</li><li>61–100: Moderate Indicators</li><li>101–140: Significant Indicators</li><li>141–160: Severe Indicators</li></ul><p>Calculate your score above to see your section totals and an explanation of your result. This assessment is for educational use.</p></article></section>';
    }
    const page = {...entry, data:{...entry.data, canonical_url:`${siteUrl}${route}`}};
    await writeRoute(route, documentHtml(page, 'page', body, route).replace('</body>', '<script defer src="/assets/js/assessment.js"></script></body>'));
    generated.push(route);
    redirects.push([`/${file}`, route]);
  }
  const storiesEntry = {
    title:'Stories',
    data:{
      seo_title:'Stories | ASAS',
      seo_description:'Read personal stories and reflections published by ASAS.'
    }
  };
  const storiesBody = `${renderHero({eyebrow:'Personal narratives',heading:'Stories',summary:'Personal reflections and lived experiences that illuminate family alienation, autonomy, caregiving and the mission behind ASAS.',background_image:'/assets/img/pexels-trarete-73723862-8502323.jpg'})}${divider('light')}<section class="section light-section"><div class="container"><div class="section-head reveal in-view"><p class="eyebrow">Published stories</p><h2>Every ServiceUp Story, in one place.</h2><p>New published stories appear here automatically, newest first.</p></div>${collectionMarkup('story','grid','Read story →')}</div></section>`;
  await writeRoute('/stories/', documentHtml(storiesEntry, 'page', storiesBody, '/stories/'));
  generated.push('/stories/');

  const searchEntry = {
    title:'Search',
    data:{
      seo_title:'Search ASAS',
      seo_description:'Search ASAS articles, stories, resources and educational pages.'
    }
  };
  const searchBody = `<section class="search-page"><div class="container narrow"><p class="eyebrow">Find information</p><h1>Search ASAS</h1><p class="search-intro">Search articles, stories, resources, assessments and educational pages.</p><form action="/search/" class="search-page-form" role="search"><label for="site-search-query">Search the website</label><div><input autofocus id="site-search-query" name="q" type="search" placeholder="Try “caregiving,” “haircut,” or “isolation”" autocomplete="off"><button class="btn yellow" type="submit">Search</button></div></form><p class="search-status" data-search-status aria-live="polite"></p><div class="search-results" data-search-results></div></div></section>`;
  await writeRoute('/search/', documentHtml(searchEntry, 'page', searchBody, '/search/'));
  generated.push('/search/');

  const searchIndex = [];
  for (const type of ['page','article','story','assessment','case-study','resource','update']) {
    for (const entry of entries(type)) {
      const route = entryPath(entry, type);
      if (/^(https?:|mailto:|tel:|#)/.test(route) || entry.slug === 'thank-you-contact') continue;
      const d = entry.data || {};
      searchIndex.push({
        title:entry.title,
        url:route,
        type:contentTypeLabel(type),
        summary:typeof summary(entry) === 'string' ? summary(entry) : searchableText(summary(entry)),
        text:searchableText([entry.title,d.summary,d.description,d.body,d.panels])
      });
    }
  }
  searchIndex.push({title:'Stories',url:'/stories/',type:'Collection',summary:'Browse every published ASAS story.',text:'stories personal narratives reflections Anna legacy haircut'});
  await fs.writeFile(path.join(out, 'search-index.json'), JSON.stringify(searchIndex));
  const annasLegacyRoute = annasStoryRoute();
  if (annasLegacyRoute) {
    for (const legacyRoute of ['/justice-for-anna/','/annas-legacy-the-story-behind-asas/']) {
      if (legacyRoute !== annasLegacyRoute) redirects.push([legacyRoute, annasLegacyRoute]);
    }
    // Preserve the former button destination for visitors who may have saved it.
    redirects.push(['/story-behind-asas/', `${annasLegacyRoute}#annas-story`]);
  }
  const notFound = {title:'Page not found',data:{seo_title:'Page not found | ASAS',seo_description:'The requested ASAS page could not be found.'}};
  await fs.writeFile(path.join(out, '404.html'), documentHtml(notFound, 'page', '<section class="error-page"><div class="container narrow"><p class="eyebrow">404</p><h1>Page not found</h1><p>The page you requested could not be found.</p><a class="btn yellow" href="/">Return home</a></div></section>', '/404'));
  await fs.writeFile(path.join(out, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: ${legacyBase}/\nSitemap: ${siteUrl}/sitemap.xml\n`);
  await fs.writeFile(path.join(out, '_headers'), `${legacyBase}/*\n  X-Robots-Tag: noindex, nofollow, noarchive\n\n/assets/*\n  Cache-Control: public, max-age=86400, stale-while-revalidate=604800\n\n/*.html\n  Cache-Control: public, max-age=0, must-revalidate\n`);
  const uniqueRedirects = [...new Map(redirects.map(([from, to]) => [from, to])).entries()];
  const contentRedirects = uniqueRedirects.map(([from, to]) => `${from} ${to} 301`).join('\n');
  await fs.writeFile(path.join(out, '_redirects'), `/legacy-reference-2026 /legacy-reference-2026/ 301\n/serviceup / 301\n/serviceup/ / 301\n/serviceup/* /:splat 301\n${contentRedirects ? `${contentRedirects}\n` : ''}/404 /404.html 404\n`);
  const urls = generated.filter(route => route !== '/thank-you-contact/' && route !== '/search/').map(route => `<url><loc>${siteUrl}${route}</loc></url>`).join('');
  await fs.writeFile(path.join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
  await fs.writeFile(path.join(out, 'serviceup-cache-manifest.json'), JSON.stringify({generated_at:new Date().toISOString(),api,route_count:generated.length,routes:generated}, null, 2));
  console.log(`Generated ${generated.length} ServiceUp pages in ${out}`);
}
await main();
