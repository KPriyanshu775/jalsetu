// Minimal English / Hindi switch. tr() returns the Hindi text when it is selected and one exists; otherwise the English text.
import { useSyncExternalStore } from 'react'

export type Lang = 'en' | 'hi'
const KEY = 'jalsetu-lang'
let lang: Lang = (() => { try { return localStorage.getItem(KEY) === 'hi' ? 'hi' : 'en' } catch { return 'en' } })()
const listeners = new Set<() => void>()
if (typeof document !== 'undefined') document.documentElement.lang = lang

export function setLang(next: Lang) {
  lang = next
  try { localStorage.setItem(KEY, next) } catch { /* storage unavailable */ }
  if (typeof document !== 'undefined') document.documentElement.lang = next
  listeners.forEach(fn => fn())
}
export const useLang = (): Lang => useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn) } }, () => lang)

const hi: Record<string, string> = {
  'Home': 'मुख्य पृष्ठ', 'Map & assets': 'मानचित्र और संपत्तियाँ', 'Pipe segments': 'पाइप खंड', 'Test loop': 'परीक्षण लूप',
  'Data sources': 'डेटा स्रोत', 'Import data': 'डेटा आयात', 'Research bench': 'अनुसंधान कक्ष', 'Simulation lab': 'सिमुलेशन प्रयोगशाला',
  'Help & FAQs': 'सहायता और अक्सर पूछे जाने वाले प्रश्न', 'Help & grievances': 'सहायता और शिकायतें', 'About & legal': 'परिचय और कानूनी',
  'My dashboard': 'मेरा डैशबोर्ड', 'Admin': 'प्रशासन', 'Sign in': 'साइन इन', 'Sign out': 'साइन आउट', 'Staff sign-in': 'कर्मचारी साइन-इन',
  'Skip to main content': 'मुख्य सामग्री पर जाएँ', 'Latest updates': 'ताज़ा सूचनाएँ', 'Notices': 'सूचनाएँ', 'View all data sources': 'सभी डेटा स्रोत देखें',
  'Delhi, India · Water pipeline monitoring and simulation': 'दिल्ली, भारत · जल पाइपलाइन निगरानी और सिमुलेशन',
  'Delhi Water Pipeline Monitoring and Simulation System': 'दिल्ली जल पाइपलाइन निगरानी एवं सिमुलेशन प्रणाली',
  'Explore the map': 'मानचित्र देखें', 'View data sources': 'डेटा स्रोत देखें',
  'Services and tools': 'सेवाएँ और उपकरण', 'Choose a workspace to begin.': 'शुरू करने के लिए कार्यक्षेत्र चुनें।',
  'How the data pathway works': 'डेटा प्रक्रिया कैसे काम करती है',
  'Data sources catalogued': 'सूचीबद्ध डेटा स्रोत', 'Public benchmark hourly records': 'सार्वजनिक बेंचमार्क के घंटेवार रिकॉर्ड',
  'Segments monitored': 'निगरानी में खंड', 'High or critical': 'उच्च या गंभीर', 'Sensor-measured': 'सेंसर से मापे गए', 'Missing readings': 'छूटी रीडिंग',
  'User ID': 'यूज़र आईडी', 'Password': 'पासवर्ड', 'Full name': 'पूरा नाम', 'Confirm password': 'पासवर्ड की पुष्टि करें',
  'Create citizen account': 'नागरिक खाता बनाएँ', 'Create account': 'खाता बनाएँ', 'Create your account': 'अपना खाता बनाएँ',
  'Citizens and authorised staff.': 'नागरिक और अधिकृत कर्मचारी।', 'Forgot password?': 'पासवर्ड भूल गए?', 'Back to sign in': 'साइन इन पर वापस',
  'Forgot your password?': 'पासवर्ड भूल गए?', 'Send reset link': 'रीसेट लिंक भेजें', 'Set new password': 'नया पासवर्ड सेट करें',
  'Choose a new password': 'नया पासवर्ड चुनें', 'Continue as guest': 'अतिथि के रूप में जारी रखें', 'You can browse without an account.': 'आप बिना खाते के भी देख सकते हैं।',
  'Light mode': 'लाइट मोड', 'Dark mode': 'डार्क मोड', 'Citizen': 'नागरिक', 'Staff': 'कर्मचारी', 'Administrator': 'प्रशासक',
  'Water pipeline network': 'जल पाइपलाइन नेटवर्क', 'Sensor telemetry': 'सेंसर टेलीमेट्री', 'Hydraulic model': 'हाइड्रोलिक मॉडल', 'Leak benchmark model': 'रिसाव बेंचमार्क मॉडल',
  'Simulated': 'सिमुलेटेड', 'Active': 'सक्रिय', 'Important': 'महत्वपूर्ण', 'Map': 'मानचित्र', 'Simulation': 'सिमुलेशन', 'Open': 'खुला',
  'Find the source': 'स्रोत खोजें', 'Qualify the data': 'डेटा की जाँच करें', 'Explore carefully': 'ध्यान से खोजें',
  'Browse the source library': 'स्रोत सूची देखें', 'Read the help pages': 'सहायता पृष्ठ पढ़ें', 'Open the research bench': 'अनुसंधान कक्ष खोलें',
  'Delhi wards on the map': 'मानचित्र पर दिल्ली के वार्ड',
  'Language': 'भाषा', 'Text size': 'अक्षर का आकार', 'Detection score over the day': 'दिन भर का पहचान स्कोर',
  'Risk': 'जोखिम', 'Segment': 'खंड', 'Age': 'आयु', 'Material': 'सामग्री', 'Source': 'स्रोत', 'Reports': 'शिकायतें',
  'Accounts and sign-in log': 'खाते और साइन-इन लॉग', 'Create a staff account': 'कर्मचारी खाता बनाएँ', 'Recent activity': 'हाल की गतिविधि',
  'Reset password': 'पासवर्ड रीसेट करें', 'Disable': 'निष्क्रिय करें', 'Enable': 'सक्रिय करें', 'Cancel': 'रद्द करें',
  'Latest': 'नवीनतम', 'Work orders': 'कार्य आदेश', 'Assigned': 'सौंपा गया', 'In progress': 'प्रगति में', 'Completed': 'पूर्ण', 'Needs review': 'समीक्षा आवश्यक',
}
export const tr = (text: string): string => (lang === 'hi' && hi[text]) || text
