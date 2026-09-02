import { Injectable, signal, computed, Pipe, PipeTransform } from '@angular/core';

export type SupportedLanguage = 'en' | 'hi' | 'pa' | 'bn' | 'te' | 'ta' | 'mr' | 'gu' | 'kn' | 'ml';

export interface LanguageOption {
  code: SupportedLanguage;
  name: string;
  nativeName: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు' },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்' },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी' },
  { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી' },
  { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ' },
  { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം' },
];

const TRANSLATIONS: Record<SupportedLanguage, Record<string, string>> = {
  en: {
    'manual.title': 'User Manual & Guides',
    'manual.version': 'v2.4 Pro Edition',
    'manual.searchPlaceholder': 'Search topics, features, questions...',
    'manual.quickNav': 'Quick Navigation',
    'manual.clearSearch': 'Clear Search',
    'manual.noResults': 'No matching manual guides found for your query.',
    'manual.tryAnother': 'Try searching another keyword or browsing all categories.',
    'manual.textDecrease': 'A-',
    'manual.textIncrease': 'A+',
    'manual.textSize': 'Text Size',
    'manual.chapter': 'Chapter',
    'manual.faq': 'Frequently Asked Questions',
    'common.back': 'Back',
    'common.done': 'Done',
    'common.close': 'Close',
    'common.search': 'Search',
    'common.install': 'INSTALL',
    'common.ad': 'Ad',
    'common.sponsored': 'Sponsored Content',
  },
  hi: {
    'manual.title': 'उपयोगकर्ता नियमावली और मार्गदर्शिका',
    'manual.version': 'v2.4 प्रो संस्करण',
    'manual.searchPlaceholder': 'विषय, सुविधाएँ या प्रश्न खोजें...',
    'manual.quickNav': 'त्वरित नेविगेशन',
    'manual.clearSearch': 'खोज साफ़ करें',
    'manual.noResults': 'आपके प्रश्न के लिए कोई मार्गदर्शिका नहीं मिली।',
    'manual.tryAnother': 'कोई अन्य कीवर्ड खोजें या सभी श्रेणियां ब्राउज़ करें।',
    'manual.textDecrease': 'A-',
    'manual.textIncrease': 'A+',
    'manual.textSize': 'टेक्स्ट साइज़',
    'manual.chapter': 'अध्याय',
    'manual.faq': 'अक्सर पूछे जाने वाले प्रश्न',
    'common.back': 'वापस',
    'common.done': 'पूर्ण',
    'common.close': 'बंद करें',
    'common.search': 'खोजें',
    'common.install': 'इंस्टॉल करें',
    'common.ad': 'विज्ञापन',
    'common.sponsored': 'प्रायोजित सामग्री',
  },
  pa: {
    'manual.title': 'ਯੂਜ਼ਰ ਮੈਨੂਅਲ ਅਤੇ ਗਾਈਡ',
    'manual.version': 'v2.4 ਪ੍ਰੋ ਐਡੀਸ਼ਨ',
    'manual.searchPlaceholder': 'ਵਿਸ਼ੇ, ਵਿਸ਼ੇਸ਼ਤਾਵਾਂ ਜਾਂ ਸਵਾਲ ਖੋਜੋ...',
    'manual.quickNav': 'ਤੁਰੰਤ ਨੇਵੀਗੇਸ਼ਨ',
    'manual.clearSearch': 'ਖੋਜ ਸਾਫ਼ ਕਰੋ',
    'manual.noResults': 'ਕੋਈ ਨਤੀਜਾ ਨਹੀਂ ਮਿਲਿਆ।',
    'manual.tryAnother': 'ਕੋਈ ਹੋਰ ਸ਼ਬਦ ਖੋਜਣ ਦੀ ਕੋਸ਼ਿਸ਼ ਕਰੋ।',
    'manual.textDecrease': 'A-',
    'manual.textIncrease': 'A+',
    'manual.textSize': 'ਅੱਖਰ ਆਕਾਰ',
    'manual.chapter': 'ਅਧਿਆਇ',
    'manual.faq': 'ਅਕਸਰ ਪੁੱਛੇ ਜਾਂਦੇ ਸਵਾਲ',
    'common.back': 'ਵਾਪਸ',
    'common.done': 'ਹੋ ਗਿਆ',
    'common.close': 'ਬੰਦ ਕਰੋ',
    'common.search': 'ਖੋਜ',
    'common.install': 'ਇੰਸਟਾਲ ਕਰੋ',
    'common.ad': 'ਇਸ਼ਤਿਹਾਰ',
    'common.sponsored': 'ਪ੍ਰਯੋਜਿਤ ਸਮੱਗਰੀ',
  },
  bn: {
    'manual.title': 'ব্যবহারকারী ম্যানুয়াল ও গাইড',
    'manual.version': 'v2.4 প্রো সংস্করণ',
    'manual.searchPlaceholder': 'বিষয় বা প্রশ্ন অনুসন্ধান করুন...',
    'manual.quickNav': 'দ্রুত নেভিগেশন',
    'manual.clearSearch': 'অনুসন্ধান মুছুন',
    'manual.noResults': 'কোনো মিল পাওয়া যায়নি।',
    'manual.tryAnother': 'অন্য কোনো কীওয়ার্ড চেষ্টা করুন।',
    'manual.textDecrease': 'A-',
    'manual.textIncrease': 'A+',
    'manual.textSize': 'হরফের আকার',
    'manual.chapter': 'অধ্যায়',
    'manual.faq': 'সাধারণ জিজ্ঞাসা',
    'common.back': 'ফিরে যান',
    'common.done': 'সম্পন্ন',
    'common.close': 'বন্ধ করুন',
    'common.search': 'অনুসন্ধান',
    'common.install': 'ইনস্টল করুন',
    'common.ad': 'বিজ্ঞাপন',
    'common.sponsored': 'প্রযোজিত বিষয়বস্তু',
  },
  te: {
    'manual.title': 'వినియోగదారు మాన్యువల్ & గైడ్లు',
    'manual.version': 'v2.4 ప్రో ఎడిషన్',
    'manual.searchPlaceholder': 'టాపిక్స్ లేదా ప్రశ్నలను శోధించండి...',
    'manual.quickNav': 'త్వరిత నావిగేషన్',
    'manual.clearSearch': 'శోధనను క్లియర్ చేయండి',
    'manual.noResults': 'ఫలితాలు కనుగొనబడలేదు.',
    'manual.tryAnother': 'మరొక పదం శోధించండి.',
    'manual.textDecrease': 'A-',
    'manual.textIncrease': 'A+',
    'manual.textSize': 'టెక్స్ట్ సైజు',
    'manual.chapter': 'అధ్యాయం',
    'manual.faq': 'తరచుగా అడిగే ప్రశ్నలు',
    'common.back': 'వెనుకకు',
    'common.done': 'పూర్తయింది',
    'common.close': 'మూసివేయి',
    'common.search': 'శోధన',
    'common.install': 'ఇన్‌స్టాల్ చేయండి',
    'common.ad': 'ప్రకటన',
    'common.sponsored': 'ప్రాయోజిత కంటెంట్',
  },
  ta: {
    'manual.title': 'பயனர் கையேடு & வழிகாட்டிகள்',
    'manual.version': 'v2.4 ப்ரோ பதிப்பு',
    'manual.searchPlaceholder': 'தலைப்புகள் அல்லது கேள்விகளைத் தேடுங்கள்...',
    'manual.quickNav': 'விரைவு வழிசெலுத்தல்',
    'manual.clearSearch': 'தேடலை அழி',
    'manual.noResults': 'முடிவுகள் எதுவும் இல்லை.',
    'manual.tryAnother': 'வேறு வார்த்தையைத் தேடுங்கள்.',
    'manual.textDecrease': 'A-',
    'manual.textIncrease': 'A+',
    'manual.textSize': 'எழுத்து அளவு',
    'manual.chapter': 'அத்தியாயம்',
    'manual.faq': 'அடிக்கடி கேட்கப்படும் கேள்விகள்',
    'common.back': 'பின்செல்',
    'common.done': 'முடிந்தது',
    'common.close': 'மூடு',
    'common.search': 'தேடு',
    'common.install': 'நிறுவு',
    'common.ad': 'விளம்பரம்',
    'common.sponsored': 'விளம்பர உள்ளடக்கம்',
  },
  mr: {
    'manual.title': 'वापरकर्ता नियमावली व मार्गदर्शिका',
    'manual.version': 'v2.4 प्रो आवृत्ती',
    'manual.searchPlaceholder': 'विषय किंवा प्रश्न शोधा...',
    'manual.quickNav': 'जलद नेव्हिगेशन',
    'manual.clearSearch': 'शोध साफ करा',
    'manual.noResults': 'कोणतीही माहिती सापडली नाही.',
    'manual.tryAnother': 'दुसरा शब्द शोधून पहा.',
    'manual.textDecrease': 'A-',
    'manual.textIncrease': 'A+',
    'manual.textSize': 'मजकूर आकार',
    'manual.chapter': 'प्रकरण',
    'manual.faq': 'नेहमी विचारले जाणारे प्रश्न',
    'common.back': 'मागे',
    'common.done': 'पूर्ण',
    'common.close': 'बंद करा',
    'common.search': 'शोधा',
    'common.install': 'इन्स्टॉल करा',
    'common.ad': 'जाहिरात',
    'common.sponsored': 'प्रायोजित सामग्री',
  },
  gu: {
    'manual.title': 'વપરાશકર્તા માર્ગદર્શિકા',
    'manual.version': 'v2.4 પ્રો આવૃત્તિ',
    'manual.searchPlaceholder': 'વિષય અથવા પ્રશ્ન શોધો...',
    'manual.quickNav': 'ઝડપી નેવિગેશન',
    'manual.clearSearch': 'શોધ સાફ કરો',
    'manual.noResults': 'કોઈ પરિણામ મળ્યું નથી.',
    'manual.tryAnother': 'અન્ય કીવર્ડ શોધો.',
    'manual.textDecrease': 'A-',
    'manual.textIncrease': 'A+',
    'manual.textSize': 'અક્ષર માપ',
    'manual.chapter': 'પ્રકરણ',
    'manual.faq': 'વારંવાર પૂછાતા પ્રશ્નો',
    'common.back': 'પાછા',
    'common.done': 'સંપન્ન',
    'common.close': 'બંધ કરો',
    'common.search': 'શોધો',
    'common.install': 'ઇન્સ્ટોલ કરો',
    'common.ad': 'જાહેરાત',
    'common.sponsored': 'પ્રાયોજિત સામગ્રી',
  },
  kn: {
    'manual.title': 'ಬಳಕೆದಾರರ ಕೈಪಿಡಿ ಮತ್ತು ಮಾರ್ಗದರ್ಶಿಗಳು',
    'manual.version': 'v2.4 ಪ್ರೊ ಆವೃತ್ತಿ',
    'manual.searchPlaceholder': 'ವಿಷಯಗಳು ಅಥವಾ ಪ್ರಶ್ನೆಗಳನ್ನು ಹುಡುಕಿ...',
    'manual.quickNav': 'ತ್ವರಿತ ನ್ಯಾವಿಗೇಶನ್',
    'manual.clearSearch': 'ಹುಡುಕಾಟ ತೆರವುಗೊಳಿಸಿ',
    'manual.noResults': 'ಯಾವುದೇ ಫಲಿತಾಂಶಗಳು ಕಂಡುಬಂದಿಲ್ಲ.',
    'manual.tryAnother': 'ಬೇರೆ ಪದ ಹುಡುಕಿ.',
    'manual.textDecrease': 'A-',
    'manual.textIncrease': 'A+',
    'manual.textSize': 'ಪಠ್ಯ ಗಾತ್ರ',
    'manual.chapter': 'ಅಧ್ಯಾಯ',
    'manual.faq': 'ಪದೇ ಪದೇ ಕೇಳಲಾಗುವ ಪ್ರಶ್ನೆಗಳು',
    'common.back': 'ಹಿಂದೆ',
    'common.done': 'ಮುಗಿದಿದೆ',
    'common.close': 'ಮುಚ್ಚು',
    'common.search': 'ಹುಡುಕಿ',
    'common.install': 'ಸ್ಥಾಪಿಸಿ',
    'common.ad': 'ಜಾಹೀರಾತು',
    'common.sponsored': 'ಪ್ರಾಯೋಜಿತ ವಿಷಯ',
  },
  ml: {
    'manual.title': 'ഉപയോക്തൃ മാനുവലും ഗൈഡുകളും',
    'manual.version': 'v2.4 പ്രോ പതിപ്പ്',
    'manual.searchPlaceholder': 'വിഷയങ്ങളോ ചോദ്യങ്ങളോ തിരയുക...',
    'manual.quickNav': 'വേഗത്തിലുള്ള നാവിഗേഷൻ',
    'manual.clearSearch': 'തിരയൽ മായ്ക്കുക',
    'manual.noResults': 'ഫലങ്ങളൊന്നും ലഭ്യമല്ല.',
    'manual.tryAnother': 'മറ്റൊരു വാക്ക് തിരയുക.',
    'manual.textDecrease': 'A-',
    'manual.textIncrease': 'A+',
    'manual.textSize': 'ടെക്സ്റ്റ് വലുപ്പം',
    'manual.chapter': 'അധ്യായം',
    'manual.faq': 'പതിവായി ചോദിക്കുന്ന ചോദ്യങ്ങൾ',
    'common.back': 'പിന്നോട്ട്',
    'common.done': 'പൂർത്തിയായി',
    'common.close': 'അടയ്ക്കുക',
    'common.search': 'തിരയുക',
    'common.install': 'ഇൻസ്റ്റാൾ ചെയ്യുക',
    'common.ad': 'പരസ്യം',
    'common.sponsored': 'സ്പോൺസേർഡ് ഉള്ളടക്കം',
  },
};

@Injectable({
  providedIn: 'root',
})
export class TranslationService {
  private readonly storageKey = 'vidora_user_language';
  readonly currentLanguage = signal<SupportedLanguage>('en');

  constructor() {
    const saved = localStorage.getItem(this.storageKey) as SupportedLanguage;
    if (saved && TRANSLATIONS[saved]) {
      this.currentLanguage.set(saved);
    }
  }

  setLanguage(lang: SupportedLanguage): void {
    if (TRANSLATIONS[lang]) {
      this.currentLanguage.set(lang);
      localStorage.setItem(this.storageKey, lang);
    }
  }

  translate(key: string, defaultText?: string): string {
    const lang = this.currentLanguage();
    const dict = TRANSLATIONS[lang] || TRANSLATIONS.en;
    return dict[key] || TRANSLATIONS.en[key] || defaultText || key;
  }
}

@Pipe({
  name: 'translate',
  standalone: true,
  pure: false,
})
export class TranslatePipe implements PipeTransform {
  constructor(private translationService: TranslationService) {}

  transform(key: string, defaultText?: string): string {
    return this.translationService.translate(key, defaultText);
  }
}
