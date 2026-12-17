using System;
using System.IO;
using System.Drawing;

class LayoutCheck {
    static void Main(string[] args) {
        int n=0;
        foreach(string sample in File.ReadAllLines(args[0])) {
            foreach(int width in new[]{189,284}) {
                using(var bitmap=new Bitmap(width,1200)) {
                    bitmap.SetResolution(100,100);
                    using(var g=Graphics.FromImage(bitmap)) {
                        g.Clear(Color.White);
                        using(var layout=new TicketLayout(g,width,Convert.FromBase64String(sample))) {
                            if(layout.Page(g,1200)) throw new Exception("Overflow");
                        }
                        using(var layout=new TicketLayout(g,width,Convert.FromBase64String(sample))) {
                            int pages=1;
                            using(var small=new Bitmap(width,95))
                            using(var page=Graphics.FromImage(small)) {
                                small.SetResolution(100,100);
                                while(layout.Page(page,95)) if(++pages>30) throw new Exception("Pagination");
                                if(pages<2) throw new Exception("Expected multiple pages");
                            }
                        }
                    }
                    int bottom=0;
                    for(int y=0;y<bitmap.Height;y++)
                        for(int x=0;x<width;x++) if(bitmap.GetPixel(x,y).R<128) {
                            if(x==0 || x==width-1) throw new Exception("Clipped");
                            bottom=y;
                        }
                    if(bottom==0) throw new Exception("Blank");
                    using(var crop=bitmap.Clone(new Rectangle(0,0,width,bottom+5),bitmap.PixelFormat))
                        crop.Save(Path.Combine(args[1],n+"-"+width+".png"));
                }
            }
            n++;
        }
    }
}
