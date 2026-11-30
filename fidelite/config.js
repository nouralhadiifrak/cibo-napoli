/* =====================================================================================================
 * ONE FILE PER CLIENT. Change the values below, then run:  node scripts/apply-config.mjs
 * (it updates manifest.webmanifest, vercel.json and supabase/02_settings.sql from this file).
 * Only the PUBLISHABLE key goes here. Never the secret / service_role key.
 * ===================================================================================================== */
window.APP_CONFIG = {
  business: {
    name: 'Dar Zitoun',                       // shown everywhere
    shortName: 'Dar Zitoun',                  // under the phone icon (max ~12 characters)
    tagline: { fr: 'Cuisine marocaine maison', ar: 'مطبخ مغربي أصيل' },
    logo: '/assets/logo.svg',                 // square logo (SVG or PNG, at least 512 px)
    icon192: '/assets/icons/icon-192.png',    // phone icon, 192 x 192
    icon512: '/assets/icons/icon-512.png',    // phone icon, 512 x 512
    city: 'Casablanca',
    address: '12 rue de la Démo, Casablanca',
    phone: '0600000000',
    email: 'contact@exemple.ma'               // shown in the privacy notice (law 09-08 contact)
  },

  // Public address of this site, used on the printable stand. Leave '' to use the current address.
  siteUrl: '',

  colors: {
    primary: '#1F5E4B',      // buttons, header, filled stamps
    onPrimary: '#FFFFFF',    // text on primary
    accent: '#E0A43A',       // reward highlight
    background: '#F7F3EC',
    surface: '#FFFFFF',      // cards
    text: '#1E1E1E',
    muted: '#6B6B6B'
  },

  loyalty: {
    stampsRequired: 10,                                      // stamps for one reward
    rewardText: { fr: '1 repas offert', ar: 'وجبة مجانية' },
    cooldownMinutes: 180,                                    // minimum time between two stamps for one customer
    stampIcon: '★'                                           // one character shown in a filled stamp
  },

  languages: ['fr', 'ar'],   // first = default. Allowed: 'fr', 'ar'
  defaultLanguage: 'fr',

  privacy: {
    controller: 'Dar Zitoun SARL',      // who is responsible for the data
    cndpNumber: '',                     // CNDP declaration number, when you have it
    retentionMonths: 24                 // customers with no visit for this long are deleted automatically
  },

  // Spam protection for /join (checked by the database)
  rateLimit: { perIp10Min: 3, perIpDay: 10, globalHour: 150 },

  // Leave both EMPTY for DEMO MODE: no database, demo data in the browser (js/demo.js).
  supabase: {
    url: '',                                   // e.g. 'https://abcd.supabase.co'
    publishableKey: ''                         // e.g. 'sb_publishable_...'
  },

  features: {
    wallet: false            // version 2: Google Wallet / Apple Wallet buttons
  }
};
