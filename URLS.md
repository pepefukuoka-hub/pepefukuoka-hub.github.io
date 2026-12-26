# 公開した住所(変えないこと)

配った住所は、あとから変えると、リンクも QR コードも使えなくなる。以下は、**動かさない・消さない**。

| 住所 | 中身 |
|---|---|
| https://pepefukuoka-hub.github.io/music/ | 音楽ツール(配る入口。QR コードも、これを指す) |
| https://pepefukuoka-hub.github.io/music/stem-ai/ | AIで楽器ごとに分ける |
| https://pepefukuoka-hub.github.io/music/video-audio/ | 動画から音を取り出す |
| https://pepefukuoka-hub.github.io/music/cut/ | 音と動画を切り取る(動画の編集エンジンは、/douga-cut/vendor/ を使う。そこも動かさない) |
| https://pepefukuoka-hub.github.io/stem-ai/ | 古い住所。上へ自動で移す(消さない) |
| https://pepefukuoka-hub.github.io/video-audio/ | 古い住所。上へ自動で移す(消さない) |
| https://pepefukuoka-hub.github.io/private/notes/ | 手書きノート（元は notes-app- リポジトリ。ノートは利用者の端末の中に保存されるので、住所を変えると、ホーム画面のアイコンが使えなくなる） |
| https://pepefukuoka-hub.github.io/work/hatsudenki-sim/ （と airfield.html・outdoor.html・assets/） | 空港設備シミュレータ。2026-11-20 に公開を終了したが、2026-12-12 に利用者の判断で元のまま公開を再開（委託先の施設の情報を含むことは了承済み。実際の地形で作った場内 airfield.html は 2026-12-26 に了承） |
| https://pepefukuoka-hub.github.io/ , /private/ , /work/ | ハブ |

## 決まり
- フォルダの名前を変える・移すときは、**古い場所に、新しい場所への自動転送ページを必ず残す**。
- push する前に `tools/check-urls.sh` を動かして、上の住所のファイルが、全部あることを確かめる。
- GitHub のアカウント名(pepefukuoka-hub)と、このリポジトリの名前(pepefukuoka-hub.github.io)は、変えない。変えると、すべての住所が変わる。
- リポジトリを、非公開にしない。無料の GitHub Pages は、公開のリポジトリでしか動かない。
