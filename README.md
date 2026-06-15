# Link Scraper Web — xuất name_price.js và name_price.csv

Web app này cho phép nhập một link website, backend serverless sẽ tự thử API phổ biến, API nhúng trong HTML/JS, JSON-LD, và HTML product cards để lấy dữ liệu dạng:

```json
[
  { "name": "Tên sản phẩm", "price": 123000 }
]
```

Không dùng Playwright. Không cần chạy localhost khi đã deploy lên Vercel.

## Deploy nhanh lên Vercel

1. Upload thư mục này lên GitHub.
2. Vào https://vercel.com/import
3. Chọn repo.
4. Deploy.
5. Mở domain Vercel, nhập link web cần lấy sản phẩm.
6. Bấm tải `name_price.js` hoặc `name_price.csv`.

## Lưu ý

Không dùng Playwright nên không thể render JavaScript client-side như trình duyệt thật. Tool hoạt động tốt với web có API public, JSON-LD, meta data, hoặc HTML render sẵn sản phẩm. Web bị chặn bot/token/captcha hoặc dữ liệu chỉ sinh sau JS phức tạp có thể không lấy được.
"# link-scraper-web"  
