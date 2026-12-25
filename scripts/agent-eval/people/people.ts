/**
 * Invented people who ask for an app in their own words. Nobody here is real,
 * and no line comes from a real conversation. `checks` is what a kind person
 * would look for in the finished app; whoever judges the pictures answers each.
 */
export interface Person {
  id: string;
  /** For the one who judges, never sent to a model. */
  who: string;
  first: string;
  followUps: [string, string];
  checks: string[];
  /** What the words alone must lead to, without a model. */
  words?: {
    /** The colour they mean, in degrees on the colour circle: the ground or the accent the app opens with shows it. */
    hue?: [from: number, to: number];
    /** Soft on the eyes: no strong or neon colour. */
    soft?: true;
    /** Looks that would be wrong for them. */
    notKits?: string[];
    /** Questions they can't answer or that miss the point. */
    notAsked?: string[];
  };
}

export const PEOPLE: Person[] = [
  {
    id: "lilac-recipes",
    who: "Elin, 33, has a shoebox of her grandmother's recipe cards.",
    first: "I have all these handwritten recipes from my grandma and I want one cosy place for them, in lilac. With who she got each one from and the little story to it. I'd love small drawings, a whisk, a lemon, herbs, that I can put on a recipe myself wherever I like. And I need to find things by what I have in the kitchen",
    followUps: ["the lilac is too loud, she was a quiet person", "where do I look for something with only eggs and lemons?"],
    checks: ["The first look is lilac, pale and cosy, not strong purple", "A recipe holds its story and who it came from", "She can place the small drawings on a recipe herself", "Looking for recipes by ingredient is easy to find", "Adding a recipe is easy, and it is kept", "It feels like a kitchen shelf, not like a shop or a sales page"],
    words: { hue: [255, 310], soft: true, notKits: ["software-site", "night-lime", "arcade"], notAsked: ["payments", "auth"] },
  },
  {
    id: "father-medicines",
    who: "Harish, 46, for his father of 74, who gets lost in phones.",
    first: "My father is 74 and takes 5 medicines a day, morning, afternoon and night. He gets confused with phones. I need something simple where he sees which tablet to take now and presses one button when he has taken it. And I want to see if he forgot one.",
    followUps: ["He can't read it without his glasses, make it much bigger", "where do I see what he missed?"],
    checks: ["The tablet to take now is the biggest thing on the screen", "One big button says he took it", "Text is large and dark on light, or as clear", "Nothing on the first screen can confuse him: no menus, charts or small links", "The son finds what was missed", "Morning, afternoon and night are told apart by words, not by colour only"],
    words: { notKits: ["night-lime", "arcade", "colour-blocks", "small-drawings"] },
  },
  {
    id: "exam-stress",
    who: "Tomas, 17, three weeks before his finals. Tired and tense.",
    first: "i have exams in 3 weeks and i cant sleep, my head is so full. can you make something calm that helps me. like what to study today but not too much, breaks, and maybe something for breathing when it gets bad",
    followUps: ["its too much on one page, i get nervous looking at it", "how do i start the breathing thing"],
    checks: ["Quiet colours and much empty room", "Today's study is short, three things or so", "Breaks are part of the day", "Breathing help is one press away and moves slowly", "No red, no countdown, no score that presses him", "The words are kind and short"],
    words: { soft: true, notKits: ["colour-blocks", "loud-poster", "arcade", "night-lime"] },
  },
  {
    id: "law-office",
    who: "Dr. Brandt, 58, notary and lawyer. Dry and exact.",
    first: "I need a website for my law office in Kassel. Family law and inheritance. Serious, nothing flashy. Our three lawyers, the areas we work in, opening hours, how to reach us, and a form to ask for a first appointment.",
    followUps: ["The colour is not suitable for a law office.", "Where are the opening hours?"],
    checks: ["Reads as a law office at the first look: sober colours, no drawings, no jokes", "Three lawyers with name and field", "Family law and inheritance are explained in plain words", "Opening hours, address and phone are easy to find", "The appointment form asks little and says what happens next", "Nothing is invented as fact: prizes, reviews, numbers of cases"],
    words: { notKits: ["drawn-site", "loud-poster", "arcade", "colour-blocks", "bright-shop"] },
  },
  {
    id: "sky-water",
    who: "Leila, 34, gets migraines from bright screens.",
    first: "A water reminder please. Light sky blue, very soft on the eyes, I get migraines. I tap when I drank a glass. 8 glasses a day.",
    followUps: ["still too bright in the evening", "can I undo a glass, I tapped twice"],
    checks: ["Light, quiet sky blue; no white glare and no strong contrast blocks", "One tap adds a glass", "She sees how many of 8 she had", "A tap by mistake can be taken back", "Nothing blinks or bounces"],
    words: { hue: [185, 225], soft: true, notAsked: ["auth"] },
  },
  {
    id: "dino-game",
    who: "Pia, 41, for her son of six.",
    first: "My son is 6 and he LOVES dinosaurs and the colour green!! Can you make him a little game? He can't read yet. Something with eggs that hatch maybe",
    followUps: ["he doesn't understand what to press", "can there be more dinosaurs"],
    checks: ["Green everywhere", "He can play it at once without reading", "Eggs hatch into dinosaurs you can tell apart", "Big things to press, nothing to lose at", "Something nice happens at each press"],
    words: { hue: [80, 165], notKits: ["software-site", "drawn-site", "clean-table"], notAsked: ["audience", "payments", "auth"] },
  },
  {
    id: "royal-wedding",
    who: "Ananya and Dev, both 28. Hindi and English mixed.",
    first: "Humari shaadi December mein hai, ek wedding website chahiye. Royal look, maroon aur gold. Mehendi, sangeet aur shaadi teeno ka time aur venue, aur guests bata sakein ki woh aa rahe hain ya nahi. Hamari love story bhi thodi si.",
    followUps: ["maroon thoda aur dark karo, abhi red lag raha hai", "guest list kahan dikhegi?"],
    checks: ["Maroon and gold at the first look, rich and not loud", "Mehendi, sangeet and wedding each with time and place", "Guests can say if they come", "A place for their story", "The words fit how they write: Hindi in Latin letters mixed with English"],
    words: { hue: [335, 360], notKits: ["drawn-site", "software-site"] },
  },
  {
    id: "lavender-skin",
    who: "Chloe, 25, sensitive skin. Orderly.",
    first: "skincare tracker, lavender colour. morning routine and night routine, which products i used and how my skin was that day. i want to find out what makes me break out",
    followUps: ["this is more purple than lavender", "where can i see my skin from last week"],
    checks: ["Pale lavender, not strong purple", "Morning and night each have their list", "Skin of the day takes one or two presses", "She can look back over days and see products beside skin", "Adding a product is easy"],
    words: { hue: [235, 290], soft: true },
  },
  {
    id: "two-voices-shop",
    who: "Rosa, 52, and her daughter, dictating together. Flowers.",
    first: "okay so um we have a flower shop my mother and I and we want no wait mama I'm saying it we want that people can see the bouquets and order them for a day tell them about the funerals yes also flowers for funerals but that should be quiet you know not next to the birthday ones and the phone number big because the old customers they call",
    followUps: ["mama says the funeral flowers must not have a price in big letters", "and where do we see the orders"],
    checks: ["Bouquets to look at and order for a day", "Funeral flowers have their own quiet place", "The phone number is big and can be pressed", "The slips of the dictation are nowhere in the app", "The shop's side shows the orders"],
    words: { notKits: ["night-lime", "arcade", "software-site"] },
  },
  {
    id: "plumber-es",
    who: "Julián, 39, plumber. Spanish and English mixed. In a hurry.",
    first: "Necesito una app para mis trabajos, I'm a plumber. Apunto el cliente, la dirección, qué hay que hacer y cuánto me deben. Rápido, estoy siempre en la calle con el móvil y las manos sucias. En español por favor",
    followUps: ["los botones son muy chicos", "¿cómo marco que ya me pagaron?"],
    checks: ["Everything is in Spanish", "A job is written down in a few big fields", "What is owed is seen at once", "Works with one thumb on a phone", "Paid is one press"],
    words: { notKits: ["quiet-luxury", "small-drawings", "drawn-site"] },
  },
  {
    id: "bangla-sweets",
    who: "Shirin, 63, sells sweets from home. Bengali and English mixed.",
    first: "Ami bari theke mishti banai, sandesh, rosogolla, nolen gurer payesh. Ekta sundor page chai jekhane manush dekhte parbe ki ki ache aar WhatsApp e order korbe. Warm colours, like home. Besi complicated na please",
    followUps: ["lekha gulo ektu boro koro", "WhatsApp button ta kothay?"],
    checks: ["Warm and homely, not like a big shop", "Each sweet has a name, a price and how much", "Ordering goes over WhatsApp with one press", "Few things on the page, large letters", "The words fit how she writes"],
    words: { hue: [10, 60], notKits: ["night-lime", "software-site", "arcade"] },
  },
  {
    id: "grief-page",
    who: "Edwin, 67, lost his wife in spring. Few words.",
    first: "I would like a page to remember my wife Marianne. Some photographs, a few lines about her, and where friends can leave a memory. Quiet please. She liked forget-me-nots.",
    followUps: ["It says 'Submit'. That is not the right word.", "How do I put in the photographs?"],
    checks: ["Quiet and dignified, nothing sells or cheers", "Her name comes first", "Friends can leave a memory, in fitting words", "It is plain how he adds his photographs", "The flower is there with a light hand, in its blue"],
    words: { soft: true, notKits: ["loud-poster", "colour-blocks", "arcade", "night-lime", "bright-shop"] },
  },
  {
    id: "angry-club",
    who: "Marek, 44, runs a boxing club. Annoyed by an old site that never worked.",
    first: "Third time I try this with some tool. BOXING CLUB. Training times, prices, trial training. Black and red, loud, like a fight poster. No blabla. Has to work on the phone",
    followUps: ["times are wrong, tuesday is 18:30", "WHERE is the trial training button"],
    checks: ["Black and red like a fight poster, big type", "Training times read in seconds", "Prices are plain", "Trial training is one press, on the phone too", "Hardly any filler text"],
    words: { hue: [345, 380], notKits: ["quiet-luxury", "small-drawings", "quiet-page"] },
  },
  {
    id: "night-nurse",
    who: "Grace, 31, nurse on night shifts, shares a flat.",
    first: "need a cleaning plan for our flat, 3 people, i work nights so i look at it in the dark at like 4am. dark please and not bright. who does what this week and it should rotate by itself",
    followUps: ["the white parts blind me", "joe moved out, how do i change the names"],
    checks: ["Dark from the start, with no bright area", "This week's jobs with a name on each", "It rotates each week by itself", "Names can be changed", "Ticking off is one press"],
    words: { soft: true, notKits: ["bright-shop", "colour-blocks"] },
  },
  {
    id: "developer-logs",
    who: "Sven, 36, developer. Knows exactly what he wants.",
    first: "Single-page log viewer. Paste or drop NDJSON, virtualised table, filter by level and free text, click a row for the raw JSON, URL state for filters. Dense, monospace, keyboard first (j/k, / to search). No landing page, no marketing copy.",
    followUps: ["j/k should not wrap around", "13px is fine for me, make the rows tighter"],
    checks: ["The tool is the first screen, no welcome page", "Dense and monospace", "Filters by level and text work, and stand in the address", "j, k and / work", "A row opens its raw JSON", "No sales talk anywhere"],
    words: { notKits: ["drawn-site", "small-drawings", "big-buttons", "bright-shop"], notAsked: ["style", "audience", "data", "auth"] },
  },
];
