# EnrollFlow 選課候補模擬器

在瀏覽器裡跑十天加退選，看候補佇列怎麼遞補。

**線上版：<https://nicktodj-boop.github.io/enrollflow/>**（首次需要載入 Java 的 CheerpJ）

## 玩法

你是一位大二學生，和 60 位模擬同學一起搶 34 門淡江資管 115-1 的真實課程。

- 加退選共 10 天，按「下一天」往前推進，同學每天也會加選、排候補、退選。
- 每天最多操作 2 次：加選、退選、排候補、取消候補，成功才算一次。沒用完的不累積，所以先搶哪一門要想清楚。
- 學分要在 10 到 16 之間；第 10 天結束時低於 10 學分，會出現失敗畫面。
- 不能衝堂，同一科只能選一班；額滿的課可以排候補。
- 有人退選時，系統從候補隊伍最前面開始遞補。排第一位也不保證選上：輪到你時如果衝堂或學分已滿，名額會交給下一位。
- 選錯了可以復原，復原成功會還回一次操作次數；按「下一天」後，前一天的操作就不能復原。

鍵盤快捷鍵：`U` 復原、`R` 打開或關閉規則、`Esc` 關閉。

## 用到的資料結構

畫面下方的「資料結構透視面板」會即時顯示佇列、堆疊和集合的內容。點一下標題列就能收合面板，再點一次即可展開。

| 結構 | 實作 | 用在哪裡 | 主要操作 |
|---|---|---|---|
| 佇列 Queue | `LinkedList` | 額滿課程的候補名單 | `offer()`、`poll()` |
| 堆疊 Stack | `ArrayDeque` | 復原上一步 | `push()`、`pop()` |
| 集合 Set | `LinkedHashSet` | 自己已佔用的時段，取交集判斷衝堂 | `retainAll()` |
| 字典 Map | `LinkedHashMap` | 用課號查課程 | `get()` |
| 清單 List | `ArrayList` | 課程總表、搜尋結果、操作紀錄 | `add()` |

## 執行方式

### 1. Open Project（終端機版）

用 NetBeans、IntelliJ IDEA、Eclipse 或 VS Code 開啟這個資料夾（Maven 專案，設定檔是 `pom.xml`），執行 `g07.enrollflow.Main`。

- 需要 JDK 9 以上：程式守 Java 8 語法，`pom.xml` 用 `maven.compiler.release = 8` 編譯，這個參數要 JDK 9 以上才支援。
- IDE 會依 `pom.xml` 自動下載 JUnit。

### 2. 指令列（不用 Maven）

```bash
javac --release 8 -encoding UTF-8 -d out $(find src/main/java -name '*.java')
java -cp out g07.enrollflow.Main
```

進入後輸入字母操作：

```
===== EnrollFlow：資料結構選課候補模擬器 =====
------------------------------------------------
 第 1 / 10 天　學分 0 / 16　今天還能操作 2 / 2 次　可復原 0 步
 已選：（無）
 候補：（無）
 C 課程列表  A 加選  D 退選  W 排候補  L 取消候補  U 復原  N 下一天  Q 離開
> 課號 > [OK] 加選成功：2210 經濟學 A，目前 2 學分
```

### 3. 在本機跑網頁版

本機執行需要 JDK 9 以上版本和 Python 3.7 以上版本。瀏覽器需要連網載入 CheerpJ，才能執行 Java 寫的選課規則與資料結構。

在專案根目錄開啟終端機，依作業系統執行下列指令。

**macOS 或 Linux**

```bash
./run.sh
```

`run.sh` 會先執行 `build.sh`，將 Java 原始碼編譯成 Java 8 的 `.class` 檔放入 `docs/`，再啟動本機伺服器。

**Windows（命令提示字元）**

```bat
build.bat
python server.py 8001
```

伺服器啟動後，保持終端機開啟，手動用瀏覽器開啟 <http://localhost:8001/>。結束時回到終端機按 `Ctrl+C` 停止伺服器。

## 執行測試

安裝 JDK 9 以上版本和 Maven 後，在專案根目錄執行：

```bash
mvn test
```

`CourseSystemTest` 檢查選課、候補與復原規則。`SimulationInvariantTest` 檢查模擬過程中各項限制是否一直成立。

## 參考

- 課程資料：淡江大學資訊管理學系 115-1 大二、大三課程，名額縮成 5 到 8 人，讓候補一定會發生；模擬同學的姓名為虛構
