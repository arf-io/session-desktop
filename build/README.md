# Building

## Application Icons

All pictures of the program's own face (`build/icons`, `icon.ico`, `icon-mac.icns`, the picture in the Windows
installer and `images/brand`) are drawn by [makeIcons.ts](./makeIcons.ts). Change the numbers there, then:

```
pnpm build:icons
```

The path in `images/brand/mark.svg` also stands in `ts/components/icon/Icons.tsx`, `background.html` and
`password.html`; `own_face_test.ts` compares them.
