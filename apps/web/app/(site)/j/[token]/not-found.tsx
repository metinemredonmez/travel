export default function InviteNotFound() {
  return (
    <div className="st-stack st-narrow">
      <h1>Bu davet artık geçerli değil</h1>
      <p>Bağlantının süresi dolmuş, kapatılmış ya da eksik kopyalanmış olabilir. Seni davet eden kişiden yeni bağlantı iste.</p>
      <p><a className="st-btn st-quiet" href="/planlar">Planlarım</a></p>
    </div>
  );
}
