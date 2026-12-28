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

- **Contracts**: har bir hujjatga bitta qator: mijoz, holati, shartnoma, aloqa ma'lumotlari, sanalar.
- **Applications**: to'ldirilgan owner-operator anketalari (`JOSHUA_INDEPENDENT OWNER CONTRACT` shabloni).
- **Activity**: hodisalar tarixi (yaratildi, yuborildi, ko'rildi, imzolandi va hokazo).

Yangi qatorlar tepaga tushadi. Ustun qatorlarning kamida 20 foizida to'lgan bo'lsagina ko'rinadi: kam ishlatilsa o'zi yo'qoladi, ko'paysa o'zi qo'shiladi.

**Documents** va **History** yashirin. Ularda PandaDoc bergan hamma ma'lumot turadi va skript toza varaqlarni shulardan yasaydi, shuning uchun ularni o'chirmang. Ko'rish uchun: pastdagi ☰ tugmasi → varaq nomi.

## Bilib qo'ying

- Toza varaqlarda header nomini o'zgartirish, ustunni surish va o'z ustuningizni qo'shish mumkin. Yashirin `ID` ustunini o'chirmang. Skript o'z ustunlaridagi qiymatlarni har safar qayta yozadi.
- Ustunlar ro'yxati, nomi va kengligi `views.js` boshida. PandaDoc maydonlarni "Text", "Dropdown1" deb ataydi, ularning ma'nosi javoblarga qarab aniqlangan.
- SSN, bank hisob raqami va routing raqami toza varaqlarga ataylab chiqarilmagan, ular faqat yashirin `Documents` da.
- O'chirilgan hujjatlar haqida PandaDoc faqat asosiy ma'lumotni beradi (nomi, holati, sanalari).
- `shared_link` ataylab yozilmaydi, chunki u orqali hujjatni mijoz nomidan ochish mumkin.
- `.env` va `google-key.json` maxfiy, ular `.gitignore` ga qo'shilgan. Jadvalda mijozlarning shaxsiy ma'lumotlari bo'ladi, uni faqat kerakli odamlarga oching.
