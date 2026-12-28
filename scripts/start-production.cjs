// Đặt chế độ production trước khi nạp AppModule hoặc bất kỳ provider nào.
function launchProduction(load = () => require('../dist/main.js')) {
  process.env.NODE_ENV = 'production';
  return load();
}

if (require.main === module) launchProduction();
module.exports = { launchProduction };
