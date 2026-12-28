# PandaDoc → Google Sheets

PandaDoc'dagi hujjatlar va ularning tarixini Google Sheets'ga yozib boradigan Node.js skripti. Qo'shimcha paket o'rnatish shart emas, Node.js 20.12 yoki yangirog'i yetarli.

## Bir martalik sozlash

Skript jadvalga yozishi uchun Google service account kaliti kerak:

1. [Google Sheets API](https://console.cloud.google.com/apis/library/sheets.googleapis.com) sahifasida loyiha tanlang (yoki yarating) va **Enable** ni bosing.
2. [Service Accounts](https://console.cloud.google.com/iam-admin/serviceaccounts) sahifasida **Create service account** ni bosing, istalgan nom bering.
3. Yaratilgan akkauntni oching: **Keys → Add key → Create new key → JSON**. Keyin ikki yo'ldan birini tanlang:
   - yuklangan faylni shu papkaga `google-key.json` nomi bilan qo'ying;
   - yoki fayldagi `client_email` va `private_key` ni `.env` ga `GOOGLE_SERVICE_ACCOUNT_EMAIL` va `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` qilib yozing (kalit qo'shtirnoq ichida, `\n` lari bilan). Ikkalasi ham bo'lsa, `.env` dagisi ishlatiladi.
4. Google Sheet'ni oching, **Share** ni bosing va service account email'ini (`...iam.gserviceaccount.com`) **Editor** qilib qo'shing.
5. `.env` faylida `SPREADSHEET_ID=` dan keyin jadval havolasini brauzerdan to'liq ko'chirib qo'ying.

## Ishga tushirish

Bir marta yangilash:

```
node sync.js
```

To'xtovsiz ishlash (hozir yangilaydi, keyin har 60 daqiqada; oraliq `.env` dagi `SYNC_MINUTES`):

```
node sync.js --watch
```

`--watch` faqat kompyuter yoniq va terminal ochiq turganda ishlaydi. Doimiy ishlashi uchun serverga qo'ying. Ikkita nusxani bir vaqtda ishga tushirmang.

Birinchi yuklash taxminan 13-15 daqiqa oladi (1192 ta hujjat uchun), chunki PandaDoc tarix so'rovlarini daqiqasiga 100 tacha bilan cheklaydi. To'xtab qolsa, qayta ishga tushiring: qolganidan davom etadi. Keyingi yangilashlar 1-2 daqiqa.

## Varaqlar

- **Documents**: har bir hujjatga bitta qator. PandaDoc'dan yangi turdagi ma'lumot kelsa, yangi header o'zi qo'shiladi.
- **History**: har bir hodisaga bitta qator (yaratildi, yuborildi, ko'rildi, imzolandi va hokazo).

## Bilib qo'ying

- Header nomini o'zgartirish, ustunni surish, qatorlarni saralash va o'z ustuningizni qo'shish mumkin. Faqat header'dagi izohni (note) o'chirmang: skript ustunni shu izoh orqali taniydi.
- PandaDoc'da ko'p maydonlarning nomi faqat "Text" yoki "Checkbox". Ular `Text [01b615a5]` ko'rinishida chiqadi. Ma'nosini bilgach, header'ni o'zingiz qayta nomlang.
- Shablonlar har xil bo'lgani uchun hozirgi ma'lumotda 878 ta ustun chiqadi. Asosiylari (nomi, holati, sanalari, mijoz, summa) eng chapda turadi.
- `Text1`, `Date1` kabi maydonlar turli shablonlarda turli ma'noda bo'lishi mumkin. `Template Name` ustuniga qarab ajrating.
- O'chirilgan hujjatlar haqida PandaDoc faqat asosiy ma'lumotni beradi (nomi, holati, sanalari).
- `shared_link` ataylab yozilmaydi, chunki u orqali hujjatni mijoz nomidan ochish mumkin.
- `.env` va `google-key.json` maxfiy, ular `.gitignore` ga qo'shilgan. Jadvalda mijozlarning shaxsiy ma'lumotlari bo'ladi, uni faqat kerakli odamlarga oching.
