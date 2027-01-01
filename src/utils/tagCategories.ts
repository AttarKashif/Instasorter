/**
 * Broad canonical category taxonomy for grouping similar Instagram tags into
 * a small, clean set of collection folders (preventing 100s of near-duplicate folders).
 */
export interface TagCategoryDefinition {
  id: string;
  /** Canonical display name for the collection folder */
  name: string;
  /** Default color when auto-creating this category folder */
  color: string;
  /** Alternative folder names or rule names that map to this category */
  aliases: string[];
  /** Exact normalized words/tags belonging to this category */
  terms: string[];
  /**
   * Longer root substrings (min 4 chars recommended) used to match compound Instagram
   * hashtags like "chestworkout", "highproteinrecipes", "tokyotravelguide", "gymlife".
   */
  compoundRoots: string[];
}

export const TAG_CATEGORIES: TagCategoryDefinition[] = [
  {
    id: 'cat_fitness',
    name: 'Fitness',
    color: '#34C759',
    aliases: ['Workouts & Fitness', 'Workout & Fitness', 'Gym', 'Workouts', 'Health & Fitness', 'Bodybuilding', 'Sports'],
    terms: [
      'fitness', 'fit', 'fitfam', 'fitlife', 'fitspo', 'fitcheck', 'gym', 'gymlife', 'gymrat',
      'gymmotivation', 'gymgirl', 'gymbro', 'workout', 'workouts', 'homeworkout', 'bodybuilding',
      'bodybuilder', 'body', 'building', 'muscle', 'muscles', 'gains', 'gainz', 'hypertrophy',
      'strength', 'strengthtraining', 'powerlifting', 'weightlifting', 'weights', 'lifting',
      'lifter', 'calisthenics', 'streetworkout', 'crossfit', 'cardio', 'hiit', 'endurance',
      'conditioning', 'athlete', 'athletic', 'training', 'exercise', 'exercises', 'abs', 'core',
      'chest', 'chestday', 'back', 'backday', 'legday', 'legs', 'armday', 'arms', 'bicep', 'biceps',
      'tricep', 'triceps', 'shoulder', 'shoulders', 'delt', 'delts', 'glute', 'glutes', 'squat',
      'squats', 'deadlift', 'deadlifts', 'bench', 'benchpress', 'pushup', 'pushups', 'pullup',
      'pullups', 'plank', 'burpee', 'kettlebell', 'dumbbell', 'dumbbells', 'barbell', 'cable',
      'machine', 'reps', 'sets', 'pr', 'bulking', 'bulk', 'cutting', 'cut', 'shred', 'shredded',
      'lean', 'toning', 'toned', 'physique', 'aesthetics', 'vascularity', 'pump', 'fatloss',
      'weightloss', 'weightgain', 'bodytransformation', 'transformation', 'progress', 'macros',
      'protein', 'highprotein', 'creatine', 'preworkout', 'bcaa', 'whey', 'supplements', 'running',
      'run', 'runner', 'jogging', 'sprint', 'marathon', 'halfmarathon', '5k', '10k', 'cycling',
      'cyclist', 'swimming', 'swimmer', 'triathlon', 'rowing', 'boxing', 'kickboxing', 'muaythai',
      'mma', 'ufc', 'bjj', 'jiujitsu', 'wrestling', 'martialarts', 'karate', 'taekwondo', 'judo',
      'pilates', 'yoga', 'yogi', 'stretching', 'stretch', 'mobility', 'flexibility', 'warmup',
      'cooldown', 'foamroll', 'recovery', 'posture', 'physio', 'physiotherapy', 'rehab',
      'physicaltherapy', 'chiro', 'chiropractic', 'personaltrainer', 'coach', 'fitnesscoach',
      'wellness', 'health', 'healthy', 'healthylifestyle', 'active', 'steps', 'sports', 'sport',
      'soccer', 'football', 'basketball', 'nba', 'baseball', 'tennis', 'pickleball', 'badminton',
      'cricket', 'golf', 'volleyball', 'rugby', 'hockey', 'skateboarding', 'surfing', 'climbing',
      'bouldering', 'skiing', 'snowboarding', 'dance', 'dancer', 'zumba',
    ],
    compoundRoots: [
      'fitness', 'workout', 'bodybuild', 'powerlift', 'weightlift', 'calisthen', 'crossfit',
      'hypertroph', 'strengthtrain', 'musclegain', 'fatloss', 'weightloss', 'legday', 'chestday',
      'backday', 'armday', 'pushday', 'pullday', 'gymrat', 'gymlife', 'gymmotiv', 'fitfam',
      'fitlife', 'pilates', 'yoga', 'cardio', 'deadlift', 'benchpress', 'squat', 'pushup', 'pullup',
      'dumbbell', 'kettlebell', 'barbell', 'mobility', 'physio', 'preworkout', 'creatine',
      'marath', 'boxing', 'kickbox', 'muaythai', 'jiujitsu', 'boulder', 'stretching',
      'gym', 'abs', 'glute', 'bicep', 'tricep',
    ],
  },
  {
    id: 'cat_food',
    name: 'Food & Recipes',
    color: '#FF9500',
    aliases: ['Recipes & Food', 'Recipes', 'Food', 'Cooking', 'Kitchen', 'Baking', 'Drinks'],
    terms: [
      'food', 'foods', 'foodie', 'foodporn', 'foodstagram', 'foodphotography', 'recipe', 'recipes',
      'easyrecipe', 'quickrecipe', 'healthyrecipe', 'cooking', 'cook', 'homecooking', 'homecook',
      'chef', 'cheflife', 'baking', 'bake', 'baker', 'bakery', 'dessert', 'desserts', 'sweet',
      'sweets', 'cake', 'cakes', 'cupcake', 'cookies', 'cookie', 'brownie', 'brownies', 'pastry',
      'pastries', 'croissant', 'bread', 'sourdough', 'dough', 'pasta', 'spaghetti', 'lasagna',
      'pizza', 'burger', 'burgers', 'sandwich', 'wrap', 'taco', 'tacos', 'burrito', 'sushi',
      'ramen', 'noodles', 'dumplings', 'gyoza', 'curry', 'biryani', 'masala', 'naan', 'dal',
      'paneer', 'salad', 'salads', 'soup', 'stew', 'steak', 'chicken', 'beef', 'pork', 'lamb',
      'turkey', 'salmon', 'tuna', 'shrimp', 'seafood', 'egg', 'eggs', 'omelette', 'avocado',
      'toast', 'pancake', 'pancakes', 'waffle', 'oatmeal', 'oats', 'granola', 'rice', 'bowls',
      'vegan', 'vegetarian', 'plantbased', 'keto', 'lowcarb', 'glutenfree', 'dairyfree', 'paleo',
      'whole30', 'mediterranean', 'mealprep', 'meal', 'meals', 'mealideas', 'dinner', 'dinnerideas',
      'lunch', 'lunchideas', 'breakfast', 'breakfastideas', 'brunch', 'snack', 'snacks', 'appetizer',
      'side', 'sauce', 'marinade', 'dressing', 'spice', 'spices', 'smoothie', 'smoothies', 'juice',
      'juicing', 'coffee', 'coffeelover', 'espresso', 'latte', 'cappuccino', 'matcha', 'tea',
      'boba', 'cafe', 'barista', 'cocktail', 'cocktails', 'mocktail', 'drink', 'drinks', 'beverage',
      'wine', 'beer', 'whiskey', 'restaurant', 'restaurants', 'streetfood', 'eats', 'yummy', 'yum',
      'delicious', 'tasty', 'homemade', 'scratch', 'kitchen', 'nutrition', 'diet', 'healthyfood',
      'eatclean', 'cleaneating', 'comfortfood', 'bbq', 'barbecue', 'grill', 'grilled', 'airfryer',
      'instantpot', 'slowcooker', 'onepot', 'spicy', 'chocolate', 'icecream', 'gelato', 'cheese',
      'garlic', 'butter', 'herb', 'herbs', 'ingredient', 'ingredients', 'indianfood', 'italianfood',
      'japanesefood', 'koreanfood', 'mexicanfood', 'chinesefood', 'thaifood', 'middleeastern',
      'greekfood', 'frenchfood', 'soulfood', 'seafoodlover', 'brunchtime', 'mukbang', 'asmrfood',
    ],
    compoundRoots: [
      'recipe', 'foodie', 'foodporn', 'foodstag', 'cooking', 'mealprep', 'baking', 'sourdough',
      'dessert', 'smoothie', 'espresso', 'barista', 'matcha', 'cocktail', 'mocktail', 'airfryer',
      'instantpot', 'streetfood', 'comfortfood', 'healthyfood', 'plantbased', 'vegetarian',
      'glutenfree', 'dairyfree', 'lowcarb', 'highproteinmeal', 'highproteinrecipe', 'proteinrecipe',
      'proteinpancake', 'proteinsmoothie', 'proteinshake', 'biryani', 'pasta', 'pizza',
      'ramen', 'sushi', 'taco', 'burger', 'curry', 'salad', 'brownie', 'cupcake', 'cookie',
      'pancake', 'waffle', 'omelet', 'coffee', 'bakery', 'pastry', 'noodle', 'dumpling',
      'bbq', 'grill', 'lunch', 'dinner', 'breakfast', 'brunch', 'snack', 'sauce', 'food',
    ],
  },
  {
    id: 'cat_travel',
    name: 'Travel',
    color: '#00C7BE',
    aliases: ['Travel & Places', 'Places', 'Trips', 'Destinations', 'Nature', 'Outdoors'],
    terms: [
      'travel', 'traveling', 'travelling', 'travelgram', 'traveler', 'traveller', 'traveltips',
      'travelguide', 'trip', 'trips', 'vacation', 'holiday', 'holidays', 'itinerary', 'destination',
      'destinations', 'wanderlust', 'exploretheworld', 'worldtravel', 'backpacking', 'backpacker',
      'solotravel', 'roadtrip', 'flight', 'flights', 'airline', 'airport', 'hotel', 'hotels',
      'resort', 'resorts', 'airbnb', 'hostel', 'villa', 'beach', 'beaches', 'coast', 'ocean',
      'island', 'islands', 'tropical', 'mountain', 'mountains', 'alps', 'peak', 'lake', 'river',
      'waterfall', 'canyon', 'valley', 'glacier', 'desert', 'forest', 'jungle', 'camping', 'camp',
      'camper', 'vanlife', 'hiking', 'hike', 'trail', 'trails', 'trek', 'trekking', 'nature',
      'naturelover', 'scenery', 'scenic', 'sunset', 'sunrise', 'view', 'views', 'city', 'cities',
      'europe', 'europetravel', 'asia', 'asiatravel', 'japan', 'japantravel', 'tokyo', 'kyoto',
      'osaka', 'korea', 'seoul', 'thailand', 'bangkok', 'phuket', 'bali', 'indonesia', 'vietnam',
      'singapore', 'malaysia', 'dubai', 'uae', 'paris', 'france', 'italy', 'rome', 'venice',
      'florence', 'amalfi', 'milan', 'london', 'uk', 'scotland', 'ireland', 'spain', 'barcelona',
      'madrid', 'portugal', 'lisbon', 'greece', 'santorini', 'mykonos', 'switzerland', 'zurich',
      'austria', 'germany', 'berlin', 'amsterdam', 'netherlands', 'prague', 'iceland', 'norway',
      'sweden', 'turkey', 'istanbul', 'cappadocia', 'egypt', 'morocco', 'newyork', 'nyc',
      'california', 'losangeles', 'la', 'sanfrancisco', 'miami', 'chicago', 'hawaii', 'mexico',
      'cancun', 'tulum', 'canada', 'vancouver', 'toronto', 'banff', 'australia', 'sydney',
      'melbourne', 'newzealand', 'india', 'goa', 'kerala', 'jaipur', 'ladakh', 'manali', 'kashmir',
      'himalayas', 'mumbai', 'delhi', 'maldives', 'tourism', 'tourist', 'sightseeing', 'hiddengem',
      'hiddengems', 'passport', 'bucketlist', 'adventure', 'adventures', 'outdoors', 'outdoor',
      'nationalpark', 'safari', 'cruise', 'staycation', 'getaway', 'weekendtrip', 'packing',
    ],
    compoundRoots: [
      'travel', 'wanderlust', 'itinerary', 'backpack', 'roadtrip', 'solotravel', 'vanlife',
      'camping', 'hiking', 'trekking', 'sightsee', 'hiddengem', 'bucketlist', 'vacation',
      'staycation', 'getaway', 'airbnb', 'resort', 'nationalpark', 'waterfall', 'island',
      'japan', 'tokyo', 'kyoto', 'paris', 'italy', 'greece', 'bali', 'dubai', 'iceland',
      'switzerland', 'thailand', 'vietnam', 'europe', 'himalaya', 'kashmir', 'ladakh',
      'adventure', 'passport', 'airline', 'flight', 'beach', 'mountain', 'nature', 'trip',
    ],
  },
  {
    id: 'cat_tech',
    name: 'Tech & Coding',
    color: '#007AFF',
    aliases: ['Tech', 'Coding', 'Programming', 'Software', 'AI', 'Gadgets', 'Web Dev'],
    terms: [
      'tech', 'technology', 'coding', 'code', 'coder', 'coders', 'programming', 'programmer',
      'developer', 'dev', 'devs', 'webdev', 'webdevelopment', 'frontend', 'backend', 'fullstack',
      'software', 'softwareengineer', 'softwaredeveloper', 'engineer', 'engineering', 'ai',
      'artificialintelligence', 'ml', 'machinelearning', 'deeplearning', 'llm', 'genai', 'chatgpt',
      'openai', 'claude', 'gemini', 'midjourney', 'prompt', 'prompts', 'promptengineering', 'agent',
      'agents', 'automation', 'n8n', 'zapier', 'python', 'javascript', 'js', 'typescript', 'ts',
      'react', 'reactjs', 'nextjs', 'nodejs', 'node', 'vue', 'vuejs', 'angular', 'svelte', 'html',
      'css', 'tailwindcss', 'tailwind', 'bootstrap', 'sass', 'java', 'csharp', 'cpp', 'rust',
      'golang', 'go', 'ruby', 'php', 'sql', 'postgres', 'mysql', 'mongodb', 'redis', 'firebase',
      'supabase', 'database', 'api', 'restapi', 'graphql', 'cloud', 'aws', 'azure', 'gcp',
      'devops', 'docker', 'kubernetes', 'k8s', 'linux', 'ubuntu', 'terminal', 'bash', 'git',
      'github', 'gitlab', 'vscode', 'cursor', 'ide', 'algorithm', 'algorithms', 'dsa', 'leetcode',
      'systemdesign', 'cybersecurity', 'security', 'infosec', 'hacking', 'ethicalhacking', 'app',
      'apps', 'appdev', 'mobiledev', 'ios', 'iosdev', 'android', 'androiddev', 'flutter', 'swift',
      'kotlin', 'reactnative', 'gadget', 'gadgets', 'hardware', 'pc', 'pcbuild', 'pcmasterrace',
      'desksetup', 'setup', 'workspace', 'wfhsetup', 'keyboard', 'mechanicalkeyboard', 'mouse',
      'monitor', 'laptop', 'macbook', 'imac', 'iphone', 'ipad', 'airpods', 'apple', 'samsung',
      'pixel', 'windows', 'vr', 'ar', 'xr', 'robotics', 'robot', 'arduino', 'raspberrypi', 'iot',
      'blockchain', 'crypto', 'bitcoin', 'ethereum', 'web3', 'data', 'datascience', 'dataanalysis',
      'bigdata', 'analytics', 'excel', 'googlesheets', 'notion', 'obsidian', 'productivityapp',
      'saas', 'nocode', 'lowcode', 'tool', 'tools', 'aitools', 'technews', 'techtips', 'computer',
      'computerscience', 'science', 'physics', 'space', 'nasa', 'astronomy', 'electronics',
    ],
    compoundRoots: [
      'coding', 'program', 'develop', 'webdev', 'frontend', 'backend', 'fullstack', 'software',
      'machinelearn', 'deeplearn', 'artificialintel', 'chatgpt', 'openai', 'midjourney',
      'prompt', 'automat', 'python', 'javascript', 'typescript', 'reactjs', 'nextjs', 'nodejs',
      'tailwind', 'database', 'graphql', 'devops', 'docker', 'kubernet', 'cybersec', 'leetcode',
      'systemdesign', 'flutter', 'reactnative', 'desksetup', 'pcbuild', 'keyboard', 'macbook',
      'iphone', 'android', 'gadget', 'robotics', 'arduino', 'blockchain', 'datasci', 'analytics',
      'aitool', 'nocode', 'techtip', 'technews', 'notion', 'excel', 'github', 'linux', 'cloud',
      'tech', 'code', 'saas', 'api', 'appdev',
    ],
  },
  {
    id: 'cat_design',
    name: 'Design & Art',
    color: '#AF52DE',
    aliases: ['Tech & Design', 'Design', 'Art', 'UI/UX', 'Creative', 'Illustration'],
    terms: [
      'design', 'designer', 'designers', 'designinspiration', 'ui', 'ux', 'uiux', 'uxdesign',
      'uidesign', 'productdesign', 'webdesign', 'appdesign', 'graphicdesign', 'graphicdesigner',
      'branddesign', 'branding', 'brandidentity', 'identity', 'logo', 'logodesign', 'logos',
      'typography', 'type', 'font', 'fonts', 'typeface', 'kerning', 'color', 'colors', 'colour',
      'colorpalette', 'palette', 'gradient', 'layout', 'grid', 'wireframe', 'prototype', 'figma',
      'figmatips', 'sketch', 'canva', 'adobe', 'illustrator', 'photoshop', 'indesign', 'framer',
      'webflow', 'motion', 'motiondesign', 'motiongraphics', 'animation', 'animator', 'aftereffects',
      '3d', '3dart', '3ddesign', 'blender', 'cinema4d', 'c4d', 'maya', 'unreal', 'render', 'cgi',
      'art', 'artist', 'artists', 'artwork', 'artoftheday', 'fineart', 'modernart', 'contemporaryart',
      'drawing', 'draw', 'drawings', 'sketching', 'sketchbook', 'doodle', 'painting', 'paint',
      'watercolor', 'watercolour', 'oilpainting', 'acrylic', 'gouache', 'pastel', 'charcoal',
      'illustration', 'illustrator', 'illustrations', 'digitalart', 'digitalpainting', 'procreate',
      'ipadart', 'conceptart', 'characterdesign', 'fanart', 'comic', 'comics', 'cartoon',
      'calligraphy', 'lettering', 'handlettering', 'poster', 'posterdesign', 'editorial', 'print',
      'packaging', 'packagingdesign', 'creative', 'creativity', 'portfolio', 'minimal', 'minimalism',
      'minimalist', 'aesthetic', 'aesthetics', 'visual', 'sculpture', 'clay', 'pottery', 'ceramics',
      'woodworking', 'carpentry', 'embroidery', 'crochet', 'knitting', 'sewing', 'origami',
      'collage', 'tattoo', 'tattoos', 'tattooart', 'tattooideas', 'ink', 'mural', 'graffiti',
      'streetart', 'museum', 'gallery', 'architecture', 'architect', 'architectural',
    ],
    compoundRoots: [
      'uidesign', 'uxdesign', 'uiux', 'webdesign', 'appdesign', 'productdesign', 'graphicdesign',
      'logodesign', 'branddesign', 'brandidentity', 'motiondesign', 'motiongraph', 'typograph',
      'colorpalette', 'figmatip', 'figma', 'canva', 'photoshop', 'illustrator', 'aftereffect',
      'webflow', 'blender', 'cinema4d', 'watercolor', 'oilpaint', 'digitalart', 'procreate',
      'conceptart', 'characterdesign', 'calligraph', 'lettering', 'posterdesign', 'packaging',
      'sketchbook', 'drawing', 'artwork', 'tattoo', 'pottery', 'ceramic', 'embroid', 'crochet',
      'architect', 'design', 'palette', 'font', 'logo', 'mural', 'graffiti', 'art',
    ],
  },
  {
    id: 'cat_fashion',
    name: 'Fashion & Style',
    color: '#FF2D55',
    aliases: ['Style & Outfits', 'Style', 'Outfits', 'Fashion', 'Menswear', 'Womenswear', 'Streetwear'],
    terms: [
      'fashion', 'fashionista', 'fashionstyle', 'fashioninspo', 'fashionblogger', 'style', 'styles',
      'styleinspo', 'styletips', 'styling', 'stylist', 'outfit', 'outfits', 'outfitideas',
      'outfitinspo', 'ootd', 'streetwear', 'streetstyle', 'mensfashion', 'mensstyle', 'menswear',
      'womensfashion', 'womenswear', 'lookbook', 'wardrobe', 'capsulewardrobe', 'closet', 'clothes',
      'clothing', 'apparel', 'garment', 'denim', 'jeans', 'trousers', 'pants', 'cargo', 'shorts',
      'shirt', 'tshirt', 'tee', 'blouse', 'sweater', 'knitwear', 'hoodie', 'hoodies', 'jacket',
      'coat', 'trench', 'blazer', 'suit', 'suits', 'tailor', 'tailoring', 'bespoke', 'dress',
      'dresses', 'skirt', 'activewear', 'athleisure', 'sneaker', 'sneakers', 'sneakerhead', 'shoes',
      'boots', 'loafers', 'heels', 'sandals', 'kicks', 'nike', 'jordan', 'adidas', 'newbalance',
      'accessories', 'watch', 'watches', 'horology', 'rolex', 'omega', 'seiko', 'jewelry',
      'jewellery', 'ring', 'necklace', 'bracelet', 'earrings', 'gold', 'silver', 'sunglasses',
      'eyewear', 'glasses', 'bag', 'bags', 'handbag', 'tote', 'leather', 'belt', 'hat', 'cap',
      'scarf', 'luxury', 'luxuryfashion', 'haute', 'couture', 'runway', 'designer', 'vintage',
      'retro', 'thrift', 'thrifting', 'thrifted', 'secondhand', 'summeroutfit', 'winteroutfit',
      'fallfashion', 'springfashion', 'oldmoney', 'quietluxury', 'minimalistfashion', 'y2k',
      'koreanfashion', 'japaneseFashion', 'grwm', 'wear', 'grooming', 'mensgrooming', 'barber',
      'barbershop', 'fade', 'haircut', 'beard', 'cologne', 'perfume', 'fragrance', 'scent',
    ],
    compoundRoots: [
      'fashion', 'outfit', 'streetwear', 'streetstyle', 'menswear', 'womenswear', 'mensstyle',
      'lookbook', 'wardrobe', 'sneaker', 'horology', 'jewelr', 'jeweller', 'sunglass', 'handbag',
      'tailor', 'thrifting', 'vintage', 'oldmoney', 'quietluxury', 'activewear', 'athleisure',
      'knitwear', 'blazer', 'hoodie', 'jacket', 'grooming', 'barber', 'perfume', 'fragrance',
      'cologne', 'ootd', 'style', 'watch', 'dress', 'denim',
    ],
  },
  {
    id: 'cat_beauty',
    name: 'Beauty & Skincare',
    color: '#FF375F',
    aliases: ['Beauty', 'Skincare', 'Makeup', 'Haircare', 'Self Care'],
    terms: [
      'beauty', 'beautytips', 'beautyhacks', 'beautyblogger', 'skincare', 'skincareroutine',
      'skincaretips', 'skin', 'glow', 'glowup', 'glowingskin', 'glassskin', 'makeup', 'makeuptutorial',
      'makeuplook', 'mua', 'cosmetics', 'lipstick', 'lipgloss', 'lipliner', 'eyeshadow',
      'foundation', 'concealer', 'blush', 'bronzer', 'highlighter', 'contour', 'mascara',
      'eyeliner', 'brows', 'eyebrows', 'lashes', 'serum', 'toner', 'moisturizer', 'cream',
      'sunscreen', 'spf', 'retinol', 'niacinamide', 'vitaminc', 'hyaluronic', 'acne', 'pores',
      'cleanser', 'exfoliate', 'mask', 'facemask', 'sheetmask', 'selfcare', 'pamper', 'spa',
      'facial', 'massage', 'guasha', 'hair', 'haircare', 'hairstyle', 'hairstyles', 'hairtutorial',
      'hairinspo', 'curlyhair', 'wavyhair', 'straighthair', 'blonde', 'brunette', 'balayage',
      'braids', 'updo', 'blowout', 'shampoo', 'conditioner', 'hairmask', 'scalp', 'nails',
      'nailart', 'naildesign', 'nailinspo', 'manicure', 'pedicure', 'gel', 'acrylicnails',
      'koreanbeauty', 'kbeauty', 'jbeauty', 'cleanbeauty', 'drugstoremakeup', 'antiaging',
    ],
    compoundRoots: [
      'skincare', 'makeup', 'cosmetic', 'lipstick', 'eyeshadow', 'concealer', 'sunscreen',
      'retinol', 'moisturiz', 'cleanser', 'exfoliat', 'facemask', 'selfcare', 'haircare',
      'hairstyle', 'hairtut', 'curlyhair', 'balayage', 'nailart', 'naildesign', 'manicure',
      'pedicure', 'kbeauty', 'cleanbeauty', 'beautytip', 'beautyhack', 'glowskin', 'glassskin',
      'guasha', 'beauty', 'serum', 'lashes', 'brows',
    ],
  },
  {
    id: 'cat_finance',
    name: 'Finance & Business',
    color: '#0A84FF',
    aliases: ['Finance & Career', 'Finance', 'Business', 'Career', 'Money', 'Investing', 'Marketing', 'Startup'],
    terms: [
      'finance', 'personalfinance', 'financialfreedom', 'financialliteracy', 'money', 'moneytips',
      'wealth', 'wealthbuilding', 'rich', 'millionaire', 'billionaire', 'invest', 'investing',
      'investment', 'investments', 'investor', 'stocks', 'stockmarket', 'stock', 'equity', 'etf',
      'etfs', 'indexfund', 'sp500', 'dividend', 'dividends', 'bond', 'bonds', 'trading', 'trader',
      'daytrading', 'swingtrading', 'options', 'forex', 'realestate', 'property', 'landlord',
      'mortgage', 'airbnbhost', 'budget', 'budgeting', 'saving', 'savings', 'save', 'frugality',
      'frugal', 'debt', 'debtfree', 'credit', 'creditcard', 'creditscore', 'tax', 'taxes', 'irs',
      'passiveincome', 'income', 'cashflow', 'sidehustle', 'hustle', 'business', 'businesses',
      'businessowner', 'smallbusiness', 'businesstips', 'entrepreneur', 'entrepreneurship',
      'startup', 'startups', 'founder', 'founders', 'cofounder', 'ceo', 'vc', 'venturecapital',
      'fundraising', 'pitch', 'pitchdeck', 'marketing', 'digitalmarketing', 'socialmedia',
      'socialmediamarketing', 'contentmarketing', 'seo', 'ads', 'metaads', 'googleads', 'copywriting',
      'emailmarketing', 'funnel', 'growth', 'growthhacking', 'sales', 'selling', 'closing',
      'ecommerce', 'ecom', 'shopify', 'amazonfba', 'dropshipping', 'printondemand', 'freelance',
      'freelancer', 'freelancing', 'agency', 'consulting', 'consultant', 'client', 'clients',
      'b2b', 'b2c', 'revenue', 'profit', 'pricing', 'economics', 'economy', 'inflation', 'fed',
      'retirement', '401k', 'ira', 'rothira', 'fire', 'accounting', 'bookkeeping', 'career',
      'careertips', 'careeradvice', 'job', 'jobs', 'jobsearch', 'hiring', 'resume', 'cv',
      'interview', 'interviewtips', 'linkedin', 'negotiation', 'salary', 'raise', 'promotion',
      'networking', 'leadership', 'leader', 'management', 'manager', 'corporate', 'office',
      'work', 'worklife', 'worklifebalance', 'wfh', 'remotework', 'remotejob', 'strategy',
    ],
    compoundRoots: [
      'finance', 'investing', 'investment', 'stockmarket', 'dividend', 'indexfund', 'daytrad',
      'swingtrad', 'realestate', 'budgeting', 'passiveincome', 'sidehustle', 'entrepreneur',
      'smallbusiness', 'businesstip', 'startup', 'venturecap', 'fundrais', 'pitchdeck',
      'marketing', 'copywrit', 'ecommerce', 'dropship', 'shopify', 'freelanc', 'consult',
      'bookkeep', 'retirement', 'creditcard', 'creditscore', 'debtfree', 'careertip',
      'careeradv', 'jobsearch', 'interview', 'remotework', 'worklife', 'leadership', 'wealth',
      'money', 'budget', 'saving', 'salary', 'resume', 'career', 'business', 'sales', 'invest',
      'trade', 'tax',
    ],
  },
  {
    id: 'cat_growth',
    name: 'Self-Growth',
    color: '#5856D6',
    aliases: ['Self-Improvement', 'Productivity', 'Mindset', 'Mental Health', 'Study', 'Education', 'Quotes', 'Books & Quotes'],
    terms: [
      'selfimprovement', 'selfgrowth', 'selfdevelopment', 'personaldevelopment', 'personalgrowth',
      'productivity', 'productive', 'productivitytips', 'habit', 'habits', 'atomichabits',
      'morningroutine', 'nightroutine', 'routine', 'routines', 'discipline', 'selfdiscipline',
      'consistency', 'focus', 'deepwork', 'concentration', 'timemanagement', 'planning', 'planner',
      'goal', 'goals', 'goalsetting', 'visionboard', 'motivation', 'motivational', 'motivate',
      'mindset', 'growthmindset', 'mentality', 'mentalhealth', 'mentalwellness', 'mindfulness',
      'mindful', 'meditation', 'meditate', 'breathwork', 'breathing', 'calm', 'peace', 'innerpeace',
      'anxiety', 'stress', 'burnout', 'healing', 'heal', 'therapy', 'therapist', 'psychology',
      'psych', 'neuroscience', 'adhd', 'journaling', 'journal', 'gratitude', 'reflection',
      'confidence', 'selfesteem', 'selflove', 'boundaries', 'stoic', 'stoicism', 'philosophy',
      'wisdom', 'advice', 'lifetips', 'lifehacks', 'lifelessons', 'lifeadvice', 'study',
      'studying', 'studygram', 'studytips', 'studymotivation', 'student', 'students', 'college',
      'university', 'school', 'exam', 'exams', 'memorize', 'learning', 'learn', 'education',
      'educational', 'knowledge', 'skills', 'softskills', 'communication', 'publicspeaking',
      'speaking', 'charisma', 'socialskills', 'persuasion', 'negotiate', 'bodylanguage',
      'emotionalintelligence', 'eq', 'sleep', 'sleeptips', 'rest', 'wellbeing', 'longevity',
      'digitaldetox', 'minimalistlife', 'intentional', 'slowliving', 'success', 'successful',
      'inspiration', 'inspirational', 'inspire', 'positivevibes', 'positivity', 'optimism',
      'quote', 'quotes', 'dailyquote', 'quoteoftheday', 'reminder', 'reminders', 'notetoself',
      'affirmation', 'affirmations', 'manifest', 'manifestation', 'karma', 'energy',
    ],
    compoundRoots: [
      'selfimprove', 'selfgrowth', 'selfdevelop', 'personaldev', 'personalgrowth', 'productiv',
      'morningrout', 'nightrout', 'discipline', 'consistenc', 'timemanag', 'goalset', 'mindset',
      'mentalhealth', 'mindful', 'meditat', 'breathwork', 'therap', 'psycholog', 'neurosci',
      'journal', 'gratitude', 'confidence', 'selfesteem', 'selflove', 'stoic', 'philosoph',
      'lifelesson', 'lifeadvic', 'lifehack', 'studytip', 'studygram', 'studymot', 'publicspeak',
      'socialskill', 'bodylang', 'emotionalintel', 'affirmation', 'manifest', 'digitaldetox',
      'slowliving', 'motivat', 'inspir', 'wisdom', 'quote', 'habit', 'focus', 'study',
    ],
  },
  {
    id: 'cat_books',
    name: 'Books & Reading',
    color: '#8E6C53',
    aliases: ['Books', 'Reading', 'Literature', 'Writing', 'Podcasts'],
    terms: [
      'book', 'books', 'bookstagram', 'booktok', 'booklover', 'bookworm', 'booknerd', 'bookaddict',
      'bookclub', 'bookreview', 'bookrecommendations', 'bookrecs', 'reading', 'reader', 'readers',
      'readinglist', 'tbr', 'currentlyreading', 'novel', 'novels', 'fiction', 'nonfiction',
      'fantasy', 'scifi', 'sciencefiction', 'mystery', 'thriller', 'crime', 'romance', 'romcom',
      'historicalfiction', 'classic', 'classics', 'biography', 'autobiography', 'memoir',
      'selfhelpbook', 'author', 'authors', 'writer', 'writers', 'writing', 'writingcommunity',
      'amwriting', 'creativewriting', 'poetry', 'poem', 'poems', 'poet', 'literature', 'library',
      'bookstore', 'bookshop', 'audiobook', 'audiobooks', 'kindle', 'ebook', 'chapter', 'pages',
      'podcast', 'podcasts', 'podcaster', 'essay', 'essays', 'newsletter', 'substack',
      'storytelling', 'story', 'history', 'worldhistory', 'ancienthistory', 'mythology', 'journalism',
    ],
    compoundRoots: [
      'bookstag', 'booktok', 'booklover', 'bookworm', 'bookclub', 'bookreview', 'bookrec',
      'readinglist', 'audiobook', 'bookstore', 'bookshop', 'nonfiction', 'sciencefiction',
      'historicalfict', 'creativewrit', 'writingcomm', 'storytell', 'podcast', 'substack',
      'poetry', 'literature', 'library', 'kindle', 'novel', 'memoir', 'author', 'books', 'book',
      'read', 'mytholog', 'history',
    ],
  },
  {
    id: 'cat_home',
    name: 'Home & Decor',
    color: '#30B0C7',
    aliases: ['Home', 'Decor', 'Interior Design', 'Gardening', 'Plants', 'DIY Home'],
    terms: [
      'home', 'homes', 'homedecor', 'decor', 'decoration', 'decorating', 'interior', 'interiors',
      'interiordesign', 'interiordesigner', 'apartment', 'apartmentliving', 'studioapartment',
      'house', 'livingroom', 'bedroom', 'kitchen', 'kitchendesign', 'bathroom', 'diningroom',
      'homeoffice', 'entryway', 'balcony', 'patio', 'porch', 'furniture', 'ikea', 'ikeahack',
      'sofa', 'couch', 'chair', 'table', 'desk', 'bed', 'bedding', 'lighting', 'lamp', 'rug',
      'rugs', 'curtains', 'pillow', 'pillows', 'wallart', 'gallerywall', 'shelf', 'shelving',
      'renovation', 'remodel', 'remodeling', 'fixerupper', 'makeover', 'roommakeover', 'roomtour',
      'hometour', 'organization', 'organize', 'organizing', 'organized', 'declutter', 'decluttering',
      'tidy', 'storage', 'pantry', 'cleaning', 'clean', 'cleaningtips', 'cleaninghacks', 'laundry',
      'cozy', 'cozyhome', 'cozyvibes', 'aestheticroom', 'roomdecor', 'roominspo', 'plant',
      'plants', 'houseplants', 'houseplant', 'indoorplants', 'plantlover', 'plantmom', 'monstera',
      'succulent', 'succulents', 'garden', 'gardening', 'gardener', 'backyard', 'landscaping',
      'lawn', 'flowers', 'floral', 'bouquet', 'homesweethome', 'tinyhome', 'cabin', 'cottage',
      'farmhouse', 'boho', 'japandi', 'scandinavian', 'midcentury', 'smarthome', 'homedesign',
    ],
    compoundRoots: [
      'homedecor', 'homedesign', 'homeoffice', 'hometour', 'homesweethome', 'interiordesign',
      'interior', 'livingroom', 'bedroom', 'diningroom', 'bathroom', 'apartment', 'roomdecor',
      'roommakeover', 'roomtour', 'gallerywall', 'wallart', 'renovat', 'remodel', 'declutter',
      'organizing', 'organization', 'cleaningtip', 'cleaninghack', 'houseplant', 'indoorplant',
      'plantlover', 'gardening', 'landscap', 'backyard', 'furniture', 'ikeahack', 'cozyhome',
      'smarthome', 'tinyhome', 'midcentury', 'japandi', 'garden', 'plant', 'decor', 'ikea',
    ],
  },
  {
    id: 'cat_photo',
    name: 'Photography & Video',
    color: '#64D2FF',
    aliases: ['Photography', 'Video', 'Filmmaking', 'Editing', 'Content Creation'],
    terms: [
      'photography', 'photo', 'photos', 'photographer', 'photoshoot', 'portrait', 'portraits',
      'portraitphotography', 'landscapephotography', 'streetphotography', 'macro', 'macrophotography',
      'wildlifephotography', 'astrophotography', 'analog', 'analogphotography', 'film',
      'filmphotography', '35mm', '120mm', 'polaroid', 'kodak', 'camera', 'cameras', 'lens', 'lenses',
      'dslr', 'mirrorless', 'sony', 'sonyalpha', 'canon', 'nikon', 'fujifilm', 'fuji', 'leica',
      'iphonephotography', 'mobilephotography', 'shotoniphone', 'lightroom', 'lightroompresets',
      'preset', 'presets', 'editing', 'photoediting', 'videoediting', 'editor', 'colorgrading',
      'colorgrade', 'lut', 'luts', 'cinematography', 'cinematographer', 'cinematic', 'filmmaking',
      'filmmaker', 'director', 'dp', 'drone', 'droneshots', 'fpv', 'dji', 'gimbal', 'tripod',
      'videography', 'videographer', 'videotips', 'broll', 'transition', 'transitions', 'capcut',
      'premiere', 'premierepro', 'finalcut', 'davinci', 'davinciresolve', 'contentcreator',
      'creator', 'ugc', 'composition', 'exposure', 'shutter', 'aperture', 'iso', 'bokeh', 'raw',
      'retouch', 'retouching', 'studio', 'softbox', 'timelapse', 'hyperlapse', 'slowmotion',
    ],
    compoundRoots: [
      'photograph', 'photoshoot', 'portrait', 'streetphoto', 'filmphoto', 'analogphoto',
      'iphonephoto', 'shotoniphone', 'lightroom', 'colorgrad', 'cinematograph', 'cinematic',
      'filmmak', 'videograph', 'videoedit', 'photoedit', 'droneshot', 'premierepro', 'davinci',
      'capcut', 'contentcreator', 'timelapse', 'hyperlapse', 'slowmo', 'retouch', 'fujifilm',
      'mirrorless', 'dslr', 'camera', 'preset', 'broll', 'bokeh', '35mm', 'leica',
    ],
  },
  {
    id: 'cat_entertainment',
    name: 'Entertainment',
    color: '#BF5AF2',
    aliases: ['Movies', 'TV Shows', 'Anime', 'Comedy', 'Memes', 'Gaming', 'Pop Culture'],
    terms: [
      'movie', 'movies', 'film', 'films', 'cinema', 'cinephile', 'moviereview', 'movienight',
      'movietime', 'tv', 'tvshow', 'tvshows', 'television', 'series', 'bingewatch', 'netflix',
      'hbo', 'hbomax', 'disney', 'disneyplus', 'primevideo', 'hulu', 'appletv', 'documentary',
      'anime', 'animeedit', 'manga', 'otaku', 'weeb', 'cosplay', 'ghibli', 'naruto', 'onepiece',
      'attackontitan', 'jjk', 'demonslayer', 'marvel', 'mcu', 'dc', 'batman', 'spiderman',
      'starwars', 'harrypotter', 'lotr', 'kpop', 'bts', 'blackpink', 'kdrama', 'celebrity',
      'celebs', 'hollywood', 'bollywood', 'oscars', 'popculture', 'entertainment', 'actor',
      'actress', 'comedy', 'comedian', 'standup', 'funny', 'funnymemes', 'funnyvideos', 'lol',
      'humor', 'humour', 'joke', 'jokes', 'meme', 'memes', 'memepage', 'dankmemes', 'skit',
      'parody', 'satire', 'relatable', 'wholesome', 'prank', 'pranks', 'laugh', 'laughing',
      'gaming', 'gamer', 'gamers', 'videogame', 'videogames', 'playstation', 'ps5', 'xbox',
      'nintendo', 'switch', 'zelda', 'pokemon', 'minecraft', 'fortnite', 'valorant', 'gta',
      'steam', 'twitch', 'streamer', 'esports', 'boardgame', 'boardgames', 'dnd', 'chess',
    ],
    compoundRoots: [
      'movie', 'cinema', 'tvshow', 'netflix', 'documentary', 'anime', 'manga', 'cosplay',
      'ghibli', 'kdrama', 'kpop', 'hollywood', 'bollywood', 'popculture', 'entertain', 'comed',
      'standup', 'funny', 'meme', 'parody', 'satire', 'relatable', 'prank', 'gaming', 'gamer',
      'videogame', 'playstation', 'nintendo', 'esports', 'streamer', 'boardgame', 'marvel',
      'starwars', 'harrypotter', 'pokemon', 'minecraft', 'valorant',
    ],
  },
  {
    id: 'cat_music',
    name: 'Music & Audio',
    color: '#FF6482',
    aliases: ['Music', 'Audio', 'Songs', 'Playlists', 'Concerts'],
    terms: [
      'music', 'musician', 'musicians', 'musiclover', 'musicproduction', 'musicproducer', 'song',
      'songs', 'songwriting', 'songwriter', 'lyrics', 'album', 'albums', 'ep', 'single', 'playlist',
      'playlists', 'spotify', 'applemusic', 'soundcloud', 'vinyl', 'vinylcommunity', 'record',
      'records', 'turntable', 'concert', 'concerts', 'livemusic', 'gig', 'festival', 'festivals',
      'coachella', 'tour', 'band', 'bands', 'singer', 'singing', 'vocalist', 'vocals', 'cover',
      'rap', 'rapper', 'hiphop', 'rnb', 'soul', 'pop', 'rock', 'indie', 'indierock', 'metal',
      'punk', 'jazz', 'blues', 'funk', 'disco', 'lofi', 'lofibeats', 'chillbeats', 'edm', 'house',
      'techno', 'trance', 'dubstep', 'electronic', 'classical', 'orchestra', 'country', 'folk',
      'reggae', 'latin', 'afrobeats', 'guitar', 'guitarist', 'electricguitar', 'acoustic', 'riff',
      'piano', 'pianist', 'keys', 'keyboardist', 'drums', 'drummer', 'percussion', 'bass', 'bassist',
      'violin', 'cello', 'saxophone', 'trumpet', 'ukulele', 'synth', 'synthesizer', 'modular',
      'ableton', 'flstudio', 'logicpro', 'producer', 'beatmaker', 'beats', 'beat', 'sample',
      'mixing', 'mastering', 'audio', 'audioengineer', 'sound', 'sounddesign', 'dj', 'djing',
      'headphones', 'iem', 'speaker', 'speakers', 'hifi', 'chords', 'melody', 'soundtrack', 'ost',
    ],
    compoundRoots: [
      'music', 'songwrit', 'playlist', 'spotify', 'vinyl', 'concert', 'festival', 'livemusic',
      'vocalist', 'hiphop', 'afrobeat', 'lofibeat', 'beatmak', 'ableton', 'flstudio', 'logicpro',
      'guitar', 'pianist', 'drummer', 'violin', 'ukulele', 'synthes', 'soundtrack', 'sounddesign',
      'audioeng', 'headphone', 'mastering', 'song', 'album', 'lyrics', 'djing', 'piano', 'drums',
      'chords', 'melody', 'rapper', 'jazz', 'techno',
    ],
  },
  {
    id: 'cat_cars',
    name: 'Cars & Vehicles',
    color: '#FF453A',
    aliases: ['Cars', 'Automotive', 'Motorcycles', 'Racing', 'Motorsport'],
    terms: [
      'car', 'cars', 'carsofinstagram', 'carporn', 'carspotter', 'auto', 'automotive', 'automobile',
      'supercar', 'supercars', 'hypercar', 'sportscar', 'jdm', 'musclecar', 'classiccar',
      'vintagecar', 'exoticcar', 'ev', 'electricvehicle', 'electriccar', 'tesla', 'rivian',
      'porsche', 'gt3', 'gt3rs', 'ferrari', 'lamborghini', 'mclaren', 'bugatti', 'koenigsegg',
      'pagani', 'bmw', 'm3', 'm4', 'm5', 'mercedes', 'amg', 'audi', 'rs6', 'r8', 'toyota', 'supra',
      'gr86', 'honda', 'civic', 'nsx', 'nissan', 'gtr', 'skyline', 'mazda', 'miata', 'rx7',
      'subaru', 'wrx', 'ford', 'mustang', 'bronco', 'chevy', 'corvette', 'camaro', 'dodge',
      'hellcat', 'jeep', 'landrover', 'defender', 'drift', 'drifting', 'race', 'racing', 'trackday',
      'nurburgring', 'motorsport', 'motorsports', 'f1', 'formula1', 'formulaone', 'motogp',
      'nascar', 'rally', 'wrc', 'motorcycle', 'motorcycles', 'motorbike', 'bike', 'bikes', 'biker',
      'bikelife', 'superbike', 'harley', 'harleydavidson', 'ducati', 'yamaha', 'kawasaki',
      'ktm', 'triumph', 'detailing', 'cardetailing', 'carwash', 'carwrap', 'tint', 'tuning',
      'tuned', 'turbo', 'v8', 'v10', 'v12', 'exhaust', 'wheels', 'rims', 'stance', 'lowered',
      'offroad', 'overlanding', '4x4', 'truck', 'trucks', 'suv', 'aviation', 'airplane', 'plane',
      'aircraft', 'pilot', 'helicopter', 'yacht', 'boat', 'sailing', 'train', 'trains',
    ],
    compoundRoots: [
      'supercar', 'hypercar', 'sportscar', 'musclecar', 'classiccar', 'vintagecar', 'carspot',
      'carporn', 'cardetail', 'carwrap', 'carwash', 'automotive', 'electriccar', 'motorsport',
      'formula1', 'motogp', 'nurburgring', 'motorcycle', 'motorbike', 'superbike', 'bikelife',
      'harley', 'ducati', 'kawasaki', 'porsche', 'ferrari', 'lamborgh', 'mclaren', 'bugatti',
      'corvette', 'mustang', 'hellcat', 'skyline', 'drifting', 'overland', 'offroad', 'aviation',
      'trackday', 'detailing', 'turbo', 'jdm', 'bmw', 'amg', 'gtr', 'tesla', 'yacht', 'pilot',
    ],
  },
  {
    id: 'cat_pets',
    name: 'Pets & Animals',
    color: '#A2845E',
    aliases: ['Pets & Nature', 'Pets', 'Animals', 'Dogs', 'Cats'],
    terms: [
      'pet', 'pets', 'petsofinstagram', 'animal', 'animals', 'wildlife', 'dog', 'dogs',
      'dogsofinstagram', 'doglover', 'doglife', 'dogmom', 'dogdad', 'puppy', 'puppies', 'puppylove',
      'pup', 'doggo', 'pupper', 'goldenretriever', 'retriever', 'labrador', 'lab', 'husky',
      'corgi', 'frenchbulldog', 'frenchie', 'bulldog', 'poodle', 'doodle', 'goldendoodle',
      'germanshepherd', 'dachshund', 'shibainu', 'shiba', 'beagle', 'pug', 'rottweiler', 'pitbull',
      'cat', 'cats', 'catsofinstagram', 'catlover', 'catlife', 'kitten', 'kittens', 'kitty',
      'meow', 'tabby', 'calico', 'ragdoll', 'mainecoon', 'bengal', 'siamese', 'bird', 'birds',
      'parrot', 'budgie', 'owl', 'duck', 'fish', 'aquarium', 'betta', 'koi', 'rabbit', 'bunny',
      'bunnies', 'guineapig', 'hamster', 'hedgehog', 'ferret', 'horse', 'horses', 'pony',
      'equestrian', 'cow', 'goat', 'sheep', 'alpaca', 'deer', 'fox', 'wolf', 'bear', 'lion',
      'tiger', 'elephant', 'panda', 'monkey', 'dolphin', 'whale', 'shark', 'turtle', 'frog',
      'lizard', 'gecko', 'snake', 'reptile', 'butterfly', 'bee', 'bees', 'rescue', 'rescuedog',
      'adopt', 'adoptdontshop', 'cuteanimals', 'petcare', 'dogtraining', 'vet', 'zoo',
    ],
    compoundRoots: [
      'dogsof', 'catsof', 'petsof', 'puppy', 'puppies', 'doglover', 'doglife', 'dogtrain',
      'rescuedog', 'goldenretriev', 'labrador', 'germanshep', 'frenchbull', 'frenchie',
      'dachshund', 'shibainu', 'goldendoodle', 'catlover', 'catlife', 'kitten', 'mainecoon',
      'aquarium', 'guineapig', 'hamster', 'hedgehog', 'equestrian', 'wildlife', 'cuteanimal',
      'adoptdontshop', 'petcare', 'parrot', 'bunny', 'corgi', 'husky', 'poodle', 'beagle',
      'doggo', 'pets', 'dog', 'cat',
    ],
  },
  {
    id: 'cat_family',
    name: 'Family & Life',
    color: '#FF9F0A',
    aliases: ['Relationships & Family', 'Family', 'Relationships', 'Parenting', 'Weddings', 'Gifts'],
    terms: [
      'relationship', 'relationships', 'dating', 'datingtips', 'datingadvice', 'date', 'dateidea',
      'dateideas', 'datenight', 'couple', 'couples', 'couplegoals', 'love', 'marriage', 'married',
      'wife', 'husband', 'wedding', 'weddings', 'weddinginspo', 'weddingdress', 'bride', 'bridal',
      'groom', 'engagement', 'engaged', 'proposal', 'anniversary', 'family', 'familytime',
      'parenting', 'parent', 'parents', 'mom', 'momlife', 'mother', 'motherhood', 'dad', 'dadlife',
      'father', 'fatherhood', 'baby', 'babies', 'newborn', 'infant', 'toddler', 'toddlers', 'kid',
      'kids', 'children', 'child', 'pregnancy', 'pregnant', 'postpartum', 'nursery', 'montessori',
      'friendship', 'friends', 'bestfriend', 'bff', 'girlsnight', 'gift', 'gifts', 'giftideas',
      'present', 'birthday', 'party', 'partyideas', 'celebration', 'holidaydecor', 'christmas',
      'halloween', 'thanksgiving', 'valentines', 'diwali', 'eid', 'easter', 'hosting', 'event',
      'events', 'eventplanning', 'tabledecor', 'tablescape', 'invitation', 'diyparty',
    ],
    compoundRoots: [
      'relationship', 'datingtip', 'datingadv', 'dateidea', 'datenight', 'couplegoal', 'marriage',
      'wedding', 'bridal', 'engagem', 'anniversary', 'parenting', 'motherhood', 'fatherhood',
      'momlife', 'dadlife', 'postpartum', 'pregnancy', 'montessori', 'newborn', 'toddler',
      'giftidea', 'partyidea', 'eventplan', 'friendship', 'christmas', 'halloween', 'thanksgiv',
      'valentine', 'birthday', 'family', 'bride', 'couple', 'baby',
    ],
  },
  {
    id: 'cat_tutorials',
    name: 'Tutorials & Tips',
    color: '#63E6E2',
    aliases: ['Tutorials', 'Tips', 'How-To', 'Guides', 'DIY', 'Hacks'],
    terms: [
      'tutorial', 'tutorials', 'howto', 'guide', 'guides', 'tip', 'tips', 'tipsandtricks',
      'tricks', 'trick', 'hack', 'hacks', 'cheatsheet', 'stepbystep', 'walkthrough', 'explainer',
      'explained', 'beginner', 'beginners', 'diy', 'diyproject', 'diyprojects', 'craft', 'crafts',
      'handmade', 'homemade', 'checklist', 'blueprint', 'framework', 'template', 'templates',
      'resource', 'resources', 'lesson', 'lessons', 'course', 'courses', 'workshop', 'masterclass',
      'infographic', 'breakdown', 'comparison', 'review', 'reviews', 'recommendation', 'recs',
      'musthave', 'essentials', 'list', 'top10', 'things', 'secrets', 'pro', 'protip', 'protips',
    ],
    compoundRoots: [
      'tutorial', 'cheatsheet', 'stepbystep', 'walkthrough', 'explainer', 'tipsandtrick',
      'diyproject', 'checklist', 'infograph', 'masterclass', 'protip', 'howto', 'beginner',
      'template', 'guide', 'hacks', 'tips', 'diy',
    ],
  },
];

function cleanAlphaNum(raw: string): string {
  return raw
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactTag(raw: string): string {
  return raw.replace(/^#+/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Precompute fast O(1) exact lookups and sorted compound roots
const EXACT_TERM_MAP = new Map<string, TagCategoryDefinition>();
const ALIAS_MAP = new Map<string, TagCategoryDefinition>();
const SORTED_ROOTS: Array<{ root: string; category: TagCategoryDefinition }> = [];

for (const cat of TAG_CATEGORIES) {
  ALIAS_MAP.set(cleanAlphaNum(cat.name), cat);
  for (const alias of cat.aliases) {
    ALIAS_MAP.set(cleanAlphaNum(alias), cat);
  }
  for (const term of cat.terms) {
    const clean = term.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (clean && !EXACT_TERM_MAP.has(clean)) {
      EXACT_TERM_MAP.set(clean, cat);
    }
  }
  for (const root of cat.compoundRoots) {
    const cleanRoot = root.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cleanRoot.length >= 3) {
      SORTED_ROOTS.push({ root: cleanRoot, category: cat });
    }
  }
}

// Longest roots first so specific stems win (e.g. "streetphoto" before "street", "bodybuild" before "body")
SORTED_ROOTS.sort((a, b) => b.root.length - a.root.length);

// Very short roots (<= 3 chars) must only match as exact tokens or bounded words, never substrings
const SAFE_SUBSTRING_ROOTS = SORTED_ROOTS.filter(entry => entry.root.length >= 4);
const SHORT_TOKEN_ROOTS = new Map<string, TagCategoryDefinition>();
for (const entry of SORTED_ROOTS) {
  if (entry.root.length === 3 && !SHORT_TOKEN_ROOTS.has(entry.root)) {
    SHORT_TOKEN_ROOTS.set(entry.root, entry.category);
  }
}

/**
 * Resolves a tag or folder name into its broad canonical category definition.
 * Uses:
 * 1) Exact category name/alias match
 * 2) Exact normalized term match (handles singular/plural & compact mashups)
 * 3) Token-by-token match (handles multi-word tags like "body building", "leg day")
 * 4) Longest compound hashtag root match (handles "chestworkout", "gymlife", "highproteinrecipes")
 */
export function resolveBroadCategory(rawInput: string): TagCategoryDefinition | null {
  if (!rawInput) return null;
  const spaced = cleanAlphaNum(rawInput);
  const compact = compactTag(rawInput);
  if (!spaced || compact.length < 2) return null;

  // 1. Exact category name or alias
  const byAlias = ALIAS_MAP.get(spaced);
  if (byAlias) return byAlias;

  // 2. Exact term match (compact form handles "body_building" -> "bodybuilding")
  const byExact = EXACT_TERM_MAP.get(compact);
  if (byExact) return byExact;

  // Check basic singularized compact form ("workouts" -> "workout", "recipes" -> "recipe")
  if (compact.endsWith('s') && compact.length > 4) {
    const sing = compact.endsWith('ies') ? `${compact.slice(0, -3)}y` : compact.slice(0, -1);
    const bySing = EXACT_TERM_MAP.get(sing);
    if (bySing) return bySing;
  }

  // 3. Multi-word token match (prefer first matching non-generic token)
  const tokens = spaced.split(' ').filter(t => t.length >= 2 && t !== 'and');
  if (tokens.length > 1) {
    for (const token of tokens) {
      const cat = EXACT_TERM_MAP.get(token) || SHORT_TOKEN_ROOTS.get(token);
      if (cat) return cat;
      if (token.endsWith('s') && token.length > 4) {
        const sing = token.endsWith('ies') ? `${token.slice(0, -3)}y` : token.slice(0, -1);
        const sCat = EXACT_TERM_MAP.get(sing);
        if (sCat) return sCat;
      }
    }
  } else if (SHORT_TOKEN_ROOTS.has(compact)) {
    return SHORT_TOKEN_ROOTS.get(compact) || null;
  }

  // 4. Compound hashtag root substring match (longest root wins)
  for (const { root, category } of SAFE_SUBSTRING_ROOTS) {
    if (compact.includes(root)) {
      return category;
    }
  }

  return null;
}

/**
 * Checks whether a collection name represents one of our broad canonical categories.
 */
export function resolveCategoryForCollectionName(name: string): TagCategoryDefinition | null {
  return resolveBroadCategory(name);
}
