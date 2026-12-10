# NEbrow — браузер на Chromium (Electron)

Вкладки, адресная строка с поиском (DuckDuckGo), назад/вперёд/обновить, менеджер загрузок
(кнопка ⬇ или Ctrl+J), ссылки `target=_blank` открываются во вкладке, вход на сайтах сохраняется.

## Запуск для разработки

Нужен Node.js (LTS).

```
npm install
npm start
```

Если Electron не скачивается (обрыв связи с GitHub):
1. `set ELECTRON_SKIP_BINARY_DOWNLOAD=1` и `npm install`
2. Скачайте в браузере `https://npmmirror.com/mirrors/electron/33.4.11/electron-v33.4.11-win32-x64.zip`
   и распакуйте в `node_modules\electron\dist`
3. `node -e "require('fs').writeFileSync('node_modules/electron/path.txt','electron.exe')"`

## Сборка для Windows (установщик)

1. `build-win.bat` — собирает папку `build\NEbrow-win` с `NEbrow.exe`
2. Откройте `nebrow.iss` в Inno Setup 6 и нажмите F9 — установщик появится в `installer\NEbrow-Setup.exe`

## Сборка для Linux (.deb и .tar.gz), можно прямо на Windows

1. Скачайте `https://npmmirror.com/mirrors/electron/33.4.11/electron-v33.4.11-linux-x64.zip`
   (в «Загрузки» или в папку проекта, распаковывать не нужно)
2. `node build-linux.js` — результат в `build\linux`

`build-linux.sh` — тот же результат, если собираете на самом Linux.

## Файлы

- `main.js` — главный процесс: окно, иконка, загрузки
- `preload.js` — мост между главным процессом и интерфейсом
- `index.html`, `styles.css`, `renderer.js` — интерфейс и логика вкладок
- `avatar.png`, `icon.ico` — иконка приложения
- `build-win.bat`, `nebrow.iss` — сборка под Windows
- `build-linux.js`, `build-linux.sh` — сборка под Linux

## 0.2.0
- Закладки (★ в адресной строке, Ctrl+D) и панель закладок
- История (Ctrl+H) с поиском
- Выбор поисковой системы: DuckDuckGo, Google, Яндекс, Bing или свой адрес
- Настройки (Ctrl+,), домашняя страница
- Тёмная тема
- Горячие клавиши работают и когда фокус внутри страницы, и в русской раскладке
