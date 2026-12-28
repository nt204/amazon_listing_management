// Chặn chủ đề dính bản quyền / thương hiệu trước khi tra H10 và gọi AI (AI chỉ ghi "Rủi ro" mà vẫn cho làm).
// Không tìm được danh sách trademark POD mở trên GitHub (12/2026) → danh sách chọn lọc, ưu tiên ít báo nhầm:
// tên chung chung (bears, eagles, giants, cardinals…) chỉ chặn khi đi cùng tên thành phố / bang có đội.

const norm = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

/** Thương hiệu, giải đấu, nhân vật, người nổi tiếng: có là chặn. */
const BRANDS = [
  "nfl", "nba", "mlb", "nhl", "ncaa", "mls", "wnba", "wwe", "ufc", "nascar", "fifa", "olympic", "olympics", "super bowl",
  "disney", "marvel", "pixar", "dc comics", "star wars", "harry potter", "hogwarts", "pokemon", "pikachu", "hello kitty",
  "sanrio", "kuromi", "barbie", "nintendo", "super mario", "zelda", "minecraft", "fortnite", "roblox", "grinch",
  "dr seuss", "peanuts", "snoopy", "charlie brown", "looney tunes", "sesame street", "paw patrol", "bluey", "peppa pig",
  "spongebob", "mickey", "minnie mouse", "lilo", "yoda", "grogu", "mandalorian", "avengers", "spider man", "spiderman",
  "batman", "superman", "wonder woman", "hulk", "iron man", "star trek", "lord of the rings", "hobbit", "game of thrones",
  "stranger things", "taylor swift", "swiftie", "elvis", "beatles", "coca cola", "harley davidson", "john deere", "jeep",
  "chevy", "corvette", "mustang gt", "budweiser", "starbucks", "squishmallow", "care bears", "my little pony",
  "transformers", "hot wheels", "scooby doo", "winnie the pooh", "toy story", "frozen elsa", "encanto", "moana",
  "nightmare before christmas", "jack skellington", "christmas vacation", "griswold", "vacation movie", "sonic the hedgehog", "hunger games", "jurassic park", "jurassic world",
  "dolly parton", "dr pepper", "home alone", "polar express", "one piece", "demon hunters", "gta", "dungeons and dragons", "dungeon crawler carl",
  "michael jackson", "the office", "world cup", "wizard of oz", "hallmark", "strawberry shortcake", "texas roadhouse",
  "lego", "black rifle coffee",
];

/**
 * Hãng khách gõ đích danh khi đi mua ("yeti tumbler" rồi mua cốc của store): tên hãng, không phải một nhóm người mua.
 * Để riêng khỏi BRANDS vì tiêu đề hàng POD hay ghi "fits Stanley" mà mẫu đó vẫn dùng tham khảo được. Chỉ ghi tên không trùng từ thường (không ghi apple, coach, target).
 */
const MAKERS = [
  "yeti", "stanley", "owala", "owalla", "hydro flask", "hydroflask", "rtic", "brumate", "contigo", "simple modern", "takeya", "nalgene", "corkcicle", "tervis",
  "spotify", "zippo", "cricut", "carhartt", "grunt style", "tesla", "honda", "porsche",
];

/** Tên đội / biệt danh riêng (không trùng từ thường). */
const TEAMS = [
  "yankees", "red sox", "white sox", "dodgers", "mets", "phillies", "astros", "padres", "mariners", "orioles", "blue jays",
  "brewers", "rockies", "diamondbacks", "marlins", "knicks", "lakers", "celtics", "cavaliers", "cavs", "mavericks", "mavs",
  "nuggets", "pistons", "clippers", "timberwolves", "trail blazers", "76ers", "sixers", "pacers", "raptors", "packers",
  "steelers", "49ers", "niners", "seahawks", "broncos", "buccaneers", "bengals", "texans", "commanders", "blackhawks",
  "red wings", "maple leafs", "canadiens", "bruins", "oilers", "canucks", "sabres", "golden knights", "blue jackets",
  "crimson tide", "buckeyes", "longhorns", "wolverines", "seminoles", "razorbacks", "tar heels", "hoosiers",
  "fighting irish", "sooners", "nittany lions", "gamecocks", "hokies",
];

/** Thành phố / bang có đội chuyên nghiệp: đi cùng môn thể thao hoặc biệt danh chung → coi là tên đội. */
const CITIES = [
  "new york", "ny", "los angeles", "la", "chicago", "boston", "philadelphia", "philly", "milwaukee", "detroit", "cleveland",
  "pittsburgh", "cincinnati", "st louis", "kansas city", "minnesota", "atlanta", "miami", "houston", "dallas", "denver",
  "seattle", "san francisco", "sf", "oakland", "san diego", "phoenix", "arizona", "tampa bay", "tampa", "baltimore",
  "washington", "toronto", "montreal", "green bay", "buffalo", "new england", "new orleans", "indianapolis", "jacksonville",
  "tennessee", "nashville", "carolina", "charlotte", "las vegas", "vegas", "utah", "sacramento", "portland",
  "oklahoma city", "okc", "memphis", "orlando", "brooklyn", "golden state", "texas", "colorado", "florida", "ottawa",
  "edmonton", "calgary", "vancouver", "winnipeg", "columbus", "anaheim", "san jose", "new jersey", "alabama", "ohio state",
  "michigan", "georgia", "clemson", "lsu", "auburn", "notre dame", "oregon", "penn state",
];
const SPORT_WORDS = [
  "baseball", "basketball", "football", "hockey", "soccer", "team", "fan", "fans",
  "bears", "bulls", "eagles", "giants", "jets", "nets", "cowboys", "patriots", "chiefs", "raiders", "ravens", "browns",
  "titans", "jaguars", "colts", "dolphins", "bills", "saints", "falcons", "panthers", "vikings", "lions", "rams",
  "cardinals", "chargers", "cubs", "tigers", "twins", "royals", "reds", "pirates", "rangers", "angels", "rays", "guardians",
  "athletics", "nationals", "braves", "warriors", "rockets", "grizzlies", "pelicans", "thunder", "magic", "suns", "kings",
  "spurs", "jazz", "wizards", "hornets", "bucks", "hawks", "heat", "penguins", "flyers", "avalanche", "lightning",
  "predators", "capitals", "islanders", "senators", "kraken", "hurricanes", "ducks", "sharks", "devils", "wild", "stars",
  "bulldogs", "tide", "tigers", "gators", "volunteers", "ducks", "huskies", "wildcats",
];

const has = (text: string, phrase: string) => text.includes(` ${phrase} `);

/** Tên hãng có trong câu, null nếu không thấy. "nikola tesla" là nhà khoa học. */
export function makerOf(text: string): string | null {
  const t = norm(text).replace(" nikola tesla ", " ");
  return MAKERS.find((b) => has(t, b)) ?? null;
}

/** Lý do chặn (tiếng Việt) nếu chủ đề là thương hiệu / đội thể thao / nhân vật có bản quyền; null nếu không thấy. */
export function ipRiskOf(nicheLabel: string): string | null {
  const t = norm(nicheLabel);
  const brand = BRANDS.find((b) => has(t, b));
  if (brand) return `Bản quyền: "${brand}" là thương hiệu / nhân vật / giải đấu có bản quyền`;
  const team = TEAMS.find((b) => has(t, b));
  if (team) return `Bản quyền: "${team}" là tên đội thể thao`;
  const city = CITIES.find((c) => has(t, c));
  const sport = city ? SPORT_WORDS.find((w) => has(t, w)) : undefined;
  if (city && sport) return `Bản quyền: "${nicheLabel.trim()}" là tên đội thể thao (thành phố + ${sport})`;
  return null;
}
